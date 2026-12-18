// The same code runs as the website and inside the iOS app (a Capacitor web
// view). The few things a web view can't do the browser's way are routed to
// native code here, so the views only ever ask "save this file" or "print".
import { Capacitor, registerPlugin } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()

/** Where invite and reset emails send people: always the website, because a
 *  link can't point at `capacitor://localhost`. */
const SITE_URL: string = import.meta.env.VITE_SITE_URL || 'https://www.lcbasketball.com/'

export function authRedirectUrl(): string {
  return isNative ? SITE_URL : location.origin + location.pathname
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  // Revoking in the same tick can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * Hand a generated file (CSV, PNG) to the user. The browser downloads it. The
 * iOS app opens the share sheet, which offers Save to Files, Save Image,
 * AirDrop, Mail and Print — a web view ignores `<a download>`.
 */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  if (!isNative) {
    download(blob, filename)
    return
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ])
  // File names come from play and opponent names; keep them to one path part.
  const safeName = filename.replace(/[/\\:*?"<>|]+/g, '-')
  try {
    const { uri } = await Filesystem.writeFile({
      path: safeName,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
    })
    await Share.share({ files: [uri] })
  } catch (e) {
    // Closing the share sheet without choosing anything is not a failure.
    if (/cancel/i.test((e as Error)?.message ?? '')) return
    window.alert(`Could not share ${safeName}.`)
  }
}

interface PrintPlugin {
  printPage(): Promise<{ completed: boolean }>
}
// Implemented in ios/App/App/CapacitorView.swift.
const Print = registerPlugin<PrintPlugin>('Print')

/** Print the current page. `window.print()` is a no-op in the iOS web view. */
export async function printPage(): Promise<void> {
  if (!isNative) {
    window.print()
    return
  }
  try {
    await Print.printPage()
  } catch {
    window.alert('Could not open the print dialog.')
  }
}
