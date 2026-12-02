import { PREVIEW_ASSETS, PREVIEW_FONT, usePreviewFont } from '../utils/preview'

// The preview picture's font comes out of the server's own bundle (`server/assets/`), so a
// built server needs no font file beside it and no font on the machine. It is read from the
// storage this app registers for its assets in nuxt.config.ts (`assets:wirebender`), not from
// `assets:server`, which holds the assets of whichever app is built: this one, or one that
// extends it as a layer and has no such font.
export default defineNitroPlugin(() => {
  usePreviewFont(async () => {
    const bytes = await useStorage(PREVIEW_ASSETS).getItemRaw<Uint8Array>(PREVIEW_FONT)
    if (!bytes) throw new Error(`the preview font is not in the server's assets (${PREVIEW_ASSETS}): ${PREVIEW_FONT}`)
    return new Uint8Array(bytes)
  })
})
