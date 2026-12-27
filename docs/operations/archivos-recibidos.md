# Archivos recibidos: copia y coste

Las fotos, audios, vídeos y documentos que mandan los clientes se guardan en un bucket privado de R2
(`MEDIA_S3_*`). Ese bucket no entra en el respaldo diario.

Cada propietario puede descargar los de su empresa desde **Ajustes → Exportar datos**: un ZIP por partes
de hasta 500 MB, con carpetas por mes y contacto y un índice (`indice.csv`) que se abre en Excel.
Hasta descargar una parte, sus archivos están solo en R2: conviene hacerlo una vez al mes.

## Cuando se llena el espacio

Cada propietario elige en la misma pantalla qué pasa:

| Opción (`accounts.media_when_full`) | Qué ocurre |
|---|---|
| Borrar los que ya descargaste (`release_exported`, por defecto) | Se retiran los confirmados más antiguos. Si no hay, los nuevos no se guardan y se avisa |
| Borrar siempre los más antiguos (`release_oldest`) | También los que no se descargaron |
| No borrar nada (`stop`) | Los nuevos no se guardan hasta que haya espacio |

También puede borrar de la nube, cuando quiera, lo ya confirmado. Un archivo retirado solo está en los ZIP y
copias que se hayan hecho. La tarea diaria repite los borrados que quedaron a medias y vuelve a intentar los
archivos de menos de 7 días que no cupieron, si ya hay hueco.

## Copia automática a un disco o NAS

Es para quien opera la instalación, no para cada empresa: la clave da acceso a los archivos de **todas**.

1. En Cloudflare, crea un token **«Object Read only»** limitado al bucket de archivos. Solo lectura: ese
   ordenador no puede borrar nada.
2. En el ordenador con el disco, `rclone config`: tipo S3, proveedor Cloudflare, con ese token (en los
   ejemplos el remoto se llama `archivos`). El disco, cifrado.
3. Prográmalo cada noche:

   ```sh
   rclone copy archivos:<bucket> /ruta/del/disco/wacrm-archivos --log-file /ruta/del/disco/rclone.log
   ```

   Siempre `copy`, **nunca `sync`**: `sync` borraría del disco lo que se retire de la nube.
4. Cada archivo se llama como el identificador de su mensaje, sin extensión. Se relaciona con el JSONL
   completo o con `indice.csv`.
5. Comprueba la copia:

   ```sh
   rclone check --one-way archivos:<bucket> /ruta/del/disco/wacrm-archivos
   ```

   Solo si no hay diferencias, puedes dar por descargado lo anterior a la copia:

   ```sql
   UPDATE public.inbound_media SET exported_at = now()
   WHERE account_id = '<empresa>' AND status = 'stored' AND exported_at IS NULL
     AND stored_at < '<hora en que empezó la copia, con zona>';
   ```

## Lo que cuesta R2

Precios de Cloudflare consultados el 24-12-2026:

| | Gratis al mes | Después |
|---|---|---|
| Espacio (promedio del máximo de cada día) | 10 GB | 0,0185 USD por GB y mes |
| Escrituras y listados (clase A) | 1 millón | 4,50 USD por millón |
| Lecturas (clase B) | 10 millones | 0,36 USD por millón |
| Descarga | Sin coste | Sin coste |
| Borrados | Sin coste | Sin coste |

Se supone que los 10 GB gratuitos son por cuenta de Cloudflare, así que los respaldos cuentan. Cloudflare
no ofrece un corte de gasto para R2, solo alertas: el tope lo aplica la base de datos.

## El tope

`MEDIA_LIMIT_GB` es el tope de toda la instalación (5 GB si no se indica). Cambia la variable y reinicia
la aplicación.

## Reparto entre empresas

| | Parte (`accounts.media_limit_bytes`) |
|---|---|
| Empresa que ya existía | La que se fijó al instalar (4 GB) |
| Cada empresa nueva | 1 GB automático |
| Toda la instalación | `MEDIA_LIMIT_GB`, 5 GB |

La suma de las partes no debe pasar del tope: si pasa, una empresa puede quedarse sin sitio aunque no haya
llenado la suya. Al añadir una empresa, comprueba:

```sql
SELECT count(*) AS empresas, count(*) FILTER (WHERE media_limit_bytes IS NULL) AS sin_limite,
  round(sum(media_limit_bytes) / 1e9, 1) AS gb_repartidos
FROM public.accounts WHERE save_inbound_media;
```

Para cambiar la parte de una empresa:

```sql
UPDATE public.accounts SET media_limit_bytes = <bytes> WHERE id = '<empresa>';
```

Con una empresa de 4 GB y una nueva ya son 5 GB. Desde la tercera, elige:

- **Subir `MEDIA_LIMIT_GB`** 1 GB por empresa (recomendado). Lo que pase de los 10 GB gratuitos,
  respaldos incluidos, cuesta 0,0185 USD por GB y mes: diez empresas más serían unos 0,19 USD al mes.
- **Bajar la parte de la empresa que ya estaba**, antes de que la llene. Bajarla no borra nada en el
  momento: con el siguiente archivo se aplica lo que esa empresa eligió para cuando se llena.

Cada propietario ve, descarga y borra solo lo suyo, y elige su propia opción. El reparto solo lo cambia quien opera la instalación.
