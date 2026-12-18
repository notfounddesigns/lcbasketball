import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.lcbasketball.app',
  appName: 'LC Basketball',
  webDir: 'dist',
  // Matches the app's black background, so nothing flashes white behind the
  // web view while it loads or rubber-bands.
  backgroundColor: '#000000',
  ios: {
    // The web view runs edge to edge; the CSS handles the safe areas itself
    // (see `html.native` in src/style.css).
    contentInset: 'never',
  },
}

export default config
