# NetStrings

See every connection your Mac makes as glowing strings, explained in plain words.

![NetStrings showing Google Chrome's connections](docs/screenshot.png)

Your Mac is the light in the middle. Each app that uses the internet grows out of it, and each string is one conversation with one server. Light moving inward is data coming in, outward is data going out.

## What it does

- Shows which apps are online and who they talk to, live.
- Explains each one in plain words: "Amazon CloudFront, part of a website you have open."
- Groups browser traffic by your open tabs, and flags anything not encrypted.
- Lets you close a tab or quit an app to cut its strings. Parts of macOS, VPNs and security tools are never cut.

## Regular and Advanced

**Regular** works right away with no password. **Advanced** asks for your Mac password once and adds macOS services, real website names, and which tab made each string. It stops completely when you switch back or quit.

## Privacy

Nothing leaves your Mac. NetStrings doesn't save or upload your traffic. The only exception is **Find location**: when you click it, that one server address is sent to ipwho.is.

## Install

Download the latest `.dmg` from [Releases](../../releases), open it, and drag NetStrings to Applications. Requires macOS 13 (Ventura) or newer, on Apple silicon or Intel. Tested on macOS 26.

## Build from source

You need Node.js 20 or newer.

```bash
npm install
npm start        # real data from your Mac
npm run demo     # fake data, good for trying it out
npm test
```

To make a signed and notarized `.dmg` with your own Apple Developer ID, see `scripts/release.sh`.

## License

MIT
