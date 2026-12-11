import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig } from './types'
import { chunkText } from './chunk'
import { embedTexts, toVectorLiteral } from './embeddings'

// ============================================================
// Knowledge base: ingest (chunk + optionally embed) and hybrid
// retrieve (semantic when an embeddings key is present, topped up with
// lexical full-text search).
// ============================================================

interface MatchRow {
  id: string
  content: string
}

// plainto_tsquery('simple', query) requires EVERY word to match, including
// greetings, stop words and typos. Keep that precise search first, then
// retry a bounded set of meaningful terms when it returns no matches.
const LEXICAL_STOP_WORDS = new Set(
  ('a al algo alguna algunas alguno algunos ante con como cómo cual cuál cuales cuáles ' +
    'cuando cuándo de del desde donde dónde el ella ellas ellos en es esa esas ese esos ' +
    'esta estas este estos favor gracias hay hola la las le les lo los me mi mis nos ' +
    'o para pero por puede pueden puedes que qué quiero quisiera se si sí sin sobre ' +
    'su sus te tiene tienen tienes tu tus un una unas unos usted ustedes y ya ' +
    'buen buenos buena buenas dia día dias días tarde tardes noche noches ' +
    'the a an and are can could do does for have i in is it me my of on please ' +
    'tell that this to want what which with you your').split(/\s+/),
)

function lexicalFallbackTerms(query: string): string[] {
  const words = query.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []
  return [...new Set(words.filter((word) => word.length >= 3 && !LEXICAL_STOP_WORDS.has(word)))].slice(0, 6)
}

/**
 * (Re)build the chunks for one document. Deletes the document's
 * existing chunks, re-chunks the content, and — when the account has an
 * embeddings key — embeds each chunk. Runs under whatever client the
 * caller passes (service-role for ingest routes).
 *
 * Throws on embedding failure so the ingest route can report it; the
 * chunks are only written once embedding (if attempted) succeeds, so a
 * failed embed never leaves half-indexed rows.
 */
export async function ingestDocument(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  documentId: string,
  content: string,
): Promise<void> {
  const chunks = chunkText(content)

  // Replace, don't append — re-ingest must be idempotent.
  const { error: delErr } = await db
    .from('ai_knowledge_chunks')
    .delete()
    .eq('document_id', documentId)
  if (delErr) throw delErr

  if (chunks.length === 0) return

  // Embed if a key is set, but DON'T let an embedding failure stop the
  // chunks from being stored: a failed embed must still leave the
  // document searchable lexically. We record the error and rethrow it
  // AFTER inserting (embedding-less) rows, so the route can warn
  // "semantic indexing failed" — which is now truthful, because lexical
  // search really does still work.
  let embeddings: number[][] | null = null
  let embedError: unknown = null
  if (config.embeddingsApiKey) {
    try {
      embeddings = await embedTexts(config.embeddingsApiKey, chunks)
    } catch (err) {
      embedError = err
    }
  }

  const rows = chunks.map((content, i) => ({
    document_id: documentId,
    account_id: accountId,
    chunk_index: i,
    content,
    embedding: embeddings ? toVectorLiteral(embeddings[i]) : null,
  }))

  const { error: insErr } = await db.from('ai_knowledge_chunks').insert(rows)
  if (insErr) throw insErr

  if (embedError) throw embedError
}

/**
 * Retrieve up to `k` knowledge excerpts relevant to `queryText`.
 *
 * Semantic-primary when an embeddings key is configured (embed the
 * query → cosine-nearest chunks), then topped up with lexical full-text
 * matches to fill `k`. Lexical-only when there's no key. Best-effort:
 * any failure (no KB, embedding error, RPC error) degrades to fewer or
 * zero results and never throws into the draft / auto-reply path.
 */
export async function retrieveKnowledge(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  queryText: string | (() => Promise<string>),
  k = 5,
): Promise<string[]> {
  if (k <= 0 || (typeof queryText === 'string' && !queryText.trim())) return []

  // Skip everything when the account has no knowledge base — otherwise
  // every draft / auto-reply would pay for a query embedding + two RPCs
  // just to get []. One cheap indexed COUNT (head, no rows) instead of a
  // paid embeddings call on the hot path.
  try {
    const { count, error } = await db
      .from('ai_knowledge_chunks')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
    if (error || !count) return []
  } catch {
    return []
  }

  const query = (typeof queryText === 'string' ? queryText : await queryText()).trim()
  if (!query) return []

  const picked = new Map<string, string>() // id → content, preserves order

  // Semantic path.
  if (config.embeddingsApiKey) {
    try {
      const [queryEmbedding] = await embedTexts(config.embeddingsApiKey, [query])
      if (queryEmbedding) {
        const { data, error } = await db.rpc('match_ai_knowledge_semantic', {
          p_account_id: accountId,
          p_query_embedding: toVectorLiteral(queryEmbedding),
          p_match_count: k,
        })
        if (!error && Array.isArray(data)) {
          for (const row of data as MatchRow[]) picked.set(row.id, row.content)
        }
      }
    } catch (err) {
      console.error('[ai knowledge] semantic retrieval failed, falling back to FTS:', err)
    }
  }

  // Lexical top-up (also the sole path when there's no embeddings key).
  if (picked.size < k) {
    try {
      const { data, error } = await db.rpc('match_ai_knowledge_fts', {
        p_account_id: accountId,
        p_query: query,
        p_match_count: k,
      })
      if (!error && Array.isArray(data)) {
        for (const row of data as MatchRow[]) {
          if (picked.size >= k) break
          if (!picked.has(row.id)) picked.set(row.id, row.content)
        }

        if (data.length === 0) {
          const terms = lexicalFallbackTerms(query)
          // A single-term query has already been tried above.
          const fallbackTerms = terms.filter((term) => term !== query.toLowerCase().trim())
          const results = await Promise.all(fallbackTerms.map(async (term) => {
            const { data: matches, error: matchError } = await db.rpc('match_ai_knowledge_fts', {
              p_account_id: accountId,
              p_query: term,
              p_match_count: k,
            })
            return !matchError && Array.isArray(matches) ? matches as MatchRow[] : []
          }))
          const ranked = new Map<string, MatchRow & { matchedTerms: number }>()
          for (const matches of results) {
            for (const row of matches) {
              const previous = ranked.get(row.id)
              if (previous) previous.matchedTerms++
              else ranked.set(row.id, { ...row, matchedTerms: 1 })
            }
          }
          // Prefer excerpts matching several terms; preserve RPC order on ties.
          for (const row of [...ranked.values()].sort((a, b) => b.matchedTerms - a.matchedTerms)) {
            if (picked.size >= k) break
            if (!picked.has(row.id)) picked.set(row.id, row.content)
          }
        }
      }
    } catch (err) {
      console.error('[ai knowledge] lexical retrieval failed:', err)
    }
  }

  return Array.from(picked.values()).slice(0, k)
}
