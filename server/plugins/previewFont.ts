import { PREVIEW_FONT, usePreviewFont } from '../utils/preview'

// The preview picture's font comes out of the server's own bundle (`server/assets/`), so a
// built server needs no font file beside it and no font on the machine.
export default defineNitroPlugin(() => {
  usePreviewFont(async () => {
    const bytes = await useStorage('assets:server').getItemRaw<Uint8Array>(PREVIEW_FONT)
    if (!bytes) throw new Error(`the preview font is not in the server's assets: ${PREVIEW_FONT}`)
    return new Uint8Array(bytes)
  })
})
