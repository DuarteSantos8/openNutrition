'use client'
// The photo of a recipe: the one on the server, or one just picked and not saved yet.
import { useEffect, useState } from 'react'
import { IS_LOCAL } from '@/lib/client/local'
import { apiFetch } from '@/lib/client/transport'

/** `id` changes with every photo, so a replaced one is asked for again. */
export interface SavedPhoto { recipeId: string; id: string }

/** Shows nothing while there is no picture to show (no connection, removed on another device). `alt` empty: the name stands next to it. */
export function RecipePhoto({ photo, small, className, alt = '' }: { photo: SavedPhoto | Blob; small?: boolean; className: string; alt?: string }) {
  const picked = photo instanceof Blob ? photo : null
  const address = photo instanceof Blob ? null : `/api/v1/recipes/${photo.recipeId}/photo?v=${photo.id}${small ? '&size=small' : ''}`
  const [got, setGot] = useState<{ of: Blob | string; url: string } | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  useEffect(() => {
    // on the phone alone no request of the browser's own reaches the server inside the app
    if (!picked && !(IS_LOCAL && address)) return
    let url = ''
    let gone = false
    const show = (b: Blob) => {
      if (gone) return
      url = URL.createObjectURL(b)
      setGot({ of: picked ?? address!, url })
    }
    if (picked) show(picked)
    else
      apiFetch(address!)
        .then(async (r) => (r.ok ? show(await r.blob()) : undefined))
        .catch(() => {})
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [picked, address])
  const src = !picked && !IS_LOCAL ? address : got && got.of === (picked ?? address) ? got.url : null
  // the place is kept while the picture is on its way
  if (!src) return <span className={className} aria-hidden="true" />
  if (src === broken) return null
  // eslint-disable-next-line @next/next/no-img-element -- private, resized already, and a blob on the phone
  return <img className={className} src={src} alt={alt} loading={small ? 'lazy' : undefined} decoding="async" onError={() => setBroken(src)} />
}
