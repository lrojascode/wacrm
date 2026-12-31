/**
 * Versión más antigua de la app móvil que este servidor acepta. Se sube al
 * desplegar un cambio que las apps anteriores no entienden.
 */
const MIN_VERSION = '0.1.0';

// Pública: la app la pregunta antes de iniciar sesión.
export function GET() {
  return Response.json(
    { min_version: MIN_VERSION },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
