// Help content: a topic list on the left, plain words on the right. Plain words for someone new to networks.

const g = (d) => `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const sw = (color, text) => `<div class="row"><span class="sw" style="color:${color}"></span><span class="v">${text}</span></div>`;

export const HELP = [
  {
    id: 'look', title: 'What you see', color: '#8cc4e8', icon: g('<circle cx="8" cy="8" r="2.2"/><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/>'),
    html: `
      <h2 id="help-title">What you see</h2>
      <p>The glowing heart in the middle is your Mac. Every app using the internet grows out of it, and every string reaching out from an app is one conversation with one server somewhere in the world.</p>
      <p>Strings appear when a conversation starts and fade away when it ends. Busy strings get thicker and brighter.</p>
      <h3>Light moves with your data</h3>
      <p>Light travelling toward the middle is data coming in, like a video downloading. Light travelling outward is data leaving your Mac, like a photo uploading.</p>
      <h3>Quiet strings</h3>
      <p>Many strings say "Quiet right now". That means the connection is open, but nothing is being sent this second. It is normal: browsers, chat and mail apps keep quiet lines open so new pages and messages arrive instantly. When data moves, the panel says how much is coming in and going out.</p>
      <h3>Moving around</h3>
      <div class="box">
        <div class="row"><span class="k">Drag</span><span class="v">Turn the network</span></div>
        <div class="row"><span class="k">Scroll or pinch</span><span class="v">Zoom in and out</span></div>
        <div class="row"><span class="k">Hover</span><span class="v">See what a string, app or your Mac is</span></div>
        <div class="row"><span class="k">Click</span><span class="v">Open every detail in plain words</span></div>
        <div class="row"><span class="k">Esc</span><span class="v">Go back one step, or close a window</span></div>
        <div class="row"><span class="k">Command L</span><span class="v">Show all apps</span></div>
        <div class="row"><span class="k">Command 1 or 2</span><span class="v">Color by app, or by privacy</span></div>
      </div>`,
  },
  {
    id: 'colors', title: 'Colors', color: '#b6a6f0', icon: g('<circle cx="8" cy="8" r="6"/><circle cx="5.6" cy="6.2" r=".9" fill="currentColor"/><circle cx="9.6" cy="5.4" r=".9" fill="currentColor"/><circle cx="11" cy="9" r=".9" fill="currentColor"/>'),
    html: `
      <h2>Colors</h2>
      <p>Use By app and By privacy at the top right to choose what color means.</p>
      <h3>Color by app</h3>
      <p>Each app gets its own color so you can follow its strings. These colors carry no warning; they only tell apps apart.</p>
      <h3>Color by privacy</h3>
      <div class="box">
        ${sw('#5ef2ff', 'Encrypted. Only the app and the server can read what is inside.')}
        ${sw('#ffb25c', 'Not encrypted. Someone on the same network could read it.')}
        ${sw('#a98bff', 'Inside your own network, like your router or printer.')}
        ${sw('#7088aa', 'Can’t tell from the outside. Most of these are encrypted too.')}
      </div>
      <h3>Brightness</h3>
      <p>The sun slider at the top makes the glow softer or stronger. NetStrings remembers your choice.</p>`,
  },
  {
    id: 'basics', title: 'Addresses and ports', color: '#aaa59b', icon: g('<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12"/>'),
    html: `
      <h2>Addresses and ports</h2>
      <h3>IP address</h3>
      <p>An IP address is like a street address for a computer, for example 142.250.72.14. Your Mac uses it to know where to send data.</p>
      <p>One address can serve many websites, and one website can use hundreds of addresses. That is why a string might say "a Google server" instead of one website.</p>
      <h3>Port</h3>
      <p>If the address is the building, the port is the door. NetStrings translates the common doors into words:</p>
      <div class="box">
        <div class="row"><span class="k">443</span><span class="v">Secure websites (HTTPS)</span></div>
        <div class="row"><span class="k">80</span><span class="v">Websites without encryption (HTTP)</span></div>
        <div class="row"><span class="k">993</span><span class="v">Reading email securely</span></div>
        <div class="row"><span class="k">5223</span><span class="v">Apple notifications</span></div>
        <div class="row"><span class="k">53</span><span class="v">Looking up website names (DNS)</span></div>
      </div>
      <h3>Website names</h3>
      <p>Computers find servers by asking a phone book called DNS: "where is youtube.com?" Advanced mode can watch those questions, so it shows real website names next to the addresses.</p>`,
  },
  {
    id: 'encryption', title: 'Encryption', color: '#a7d39a', icon: g('<rect x="3.5" y="7" width="9" height="7" rx="1.6"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
    html: `
      <h2>Encryption</h2>
      <p>Encryption scrambles data so only the two ends of a conversation can read it. Almost every app encrypts by default, using a method called TLS. The lock in your browser means the same thing.</p>
      <h3>What encryption hides</h3>
      <p>The contents: your messages, passwords, the video itself, the page you read.</p>
      <h3>What it does not hide</h3>
      <p>Who is talking to whom, when, and how much. That is exactly what NetStrings draws. Your Wi Fi owner and your internet provider can see the same kind of picture.</p>`,
  },
  {
    id: 'modes', title: 'Regular and Advanced', color: '#b6a6f0', icon: g('<path d="M8 1.8 13 4v4c0 3-2.2 5.3-5 6.2C5.2 13.3 3 11 3 8V4z"/>'),
    html: `
      <h2>Regular and Advanced</h2>
      <h3>Regular</h3>
      <p>Works right away with no password. Shows your own apps, the servers they talk to, how much data flows, and what each port is normally used for.</p>
      <h3>Advanced</h3>
      <p>Asks for your Mac password once, because macOS only lets an administrator watch the network directly. It adds:</p>
      <ul>
        <li>Strings from built in macOS services and other users</li>
        <li>Real website names, from the lookups your Mac makes</li>
        <li>Proof of encryption: it sees the secure handshake happen</li>
        <li>Anything sent without encryption, so you can see what is exposed</li>
        <li>Each browser's strings sorted by website and tab</li>
        <li>Cutting strings without asking for your password each time</li>
      </ul>
      <p>Switching back to Regular stops all of it and puts your settings back.</p>`,
  },
  {
    id: 'cut', title: 'Cutting a string', color: '#e46b6b', icon: g('<circle cx="4.5" cy="4.5" r="2"/><circle cx="4.5" cy="11.5" r="2"/><path d="M6.2 5.8 13.5 13M6.2 10.2 13.5 3"/>'),
    html: `
      <h2>Cutting a string</h2>
      <p>Click an app, a website or a string. The panel that opens has a red button at the bottom:</p>
      <div class="box">
        <div class="row stack"><span class="k">Close the tab</span><span class="v">For a website, closes the tabs that made the string. The browser keeps running.</span></div>
        <div class="row stack"><span class="k">Quit the app</span><span class="v">Closes the app, and every string it made fades away.</span></div>
      </div>
      <p>Parts of macOS, VPNs like Tailscale, and security tools show a lock instead. Cutting them would break your Mac or drop your protection, so NetStrings leaves them alone.</p>
      <h3>Things to know</h3>
      <ul>
        <li>Apps often reconnect to a different server, so one cut does not block an app forever.</li>
        <li>Big companies share servers across services. Cutting a Google or Apple server can break other things for a while.</li>
        <li>Leave macOS services alone unless you know what they do. Some keep your Mac updated and secure.</li>
      </ul>`,
  },
  {
    id: 'myths', title: 'Common mix ups', color: '#e0b45c', icon: g('<path d="M6 12.5h4M6.5 14.5h3M8 1.8a4.2 4.2 0 0 0-2.4 7.6c.5.4.8 1 .8 1.6v.2h3.2V11c0-.6.3-1.2.8-1.6A4.2 4.2 0 0 0 8 1.8z"/>'),
    html: `
      <h2>Common mix ups</h2>
      <div class="box">
        <div class="row stack"><span class="k">Lots of strings means I’m hacked</span><span class="v">Not true. A normal Mac keeps 30 to 150 connections open. One web page alone can open dozens.</span></div>
        <div class="row stack"><span class="k">A strange name means something bad</span><span class="v">Not true. Akamai, CloudFront, Fastly and 1e100.net deliver content for the apps you use. They are the delivery trucks, not the store.</span></div>
        <div class="row stack"><span class="k">A server in another country is suspicious</span><span class="v">Not true. Big services copy themselves around the world, and your app uses whichever copy answers fastest.</span></div>
        <div class="row stack"><span class="k">Encrypted means safe</span><span class="v">Not quite. Encryption protects data on the way. It says nothing about whether you trust the app on the other end.</span></div>
        <div class="row stack"><span class="k">Not encrypted means I’m being spied on</span><span class="v">Not true. It means someone could read it, not that anyone is. On public Wi Fi it matters more.</span></div>
        <div class="row stack"><span class="k">The IP address is the website</span><span class="v">Not quite. One address can host thousands of sites, and big sites use many addresses.</span></div>
        <div class="row stack"><span class="k">Private browsing hides my traffic</span><span class="v">Not true. It only skips saving history on your Mac. The strings still leave your Mac.</span></div>
        <div class="row stack"><span class="k">A VPN hides everything</span><span class="v">Not quite. Many strings point to the VPN company instead. It moves who can see your traffic.</span></div>
        <div class="row stack"><span class="k">Cookies are viruses</span><span class="v">Not true. Cookies are small notes a site saves so it remembers you.</span></div>
      </div>`,
  },
  {
    id: 'privacy', title: 'Your privacy', color: '#8cc4e8', icon: g('<path d="M8 1.8 13 4v4c0 3-2.2 5.3-5 6.2C5.2 13.3 3 11 3 8V4z"/><path d="m5.8 8 1.6 1.6L10.4 6.6"/>'),
    html: `
      <h2>Your privacy</h2>
      <p>Everything NetStrings sees stays on your Mac. It never saves your traffic to disk and never uploads anything.</p>
      <div class="box">
        <div class="row stack"><span class="k">Server names</span><span class="v">Your Mac asks its usual DNS server for the name behind an address, the same way any app does.</span></div>
        <div class="row stack"><span class="k">Find location</span><span class="v">Off until you click it. Then that one address is sent to ipwho.is.</span></div>
      </div>
      <p>NetStrings remembers only your settings, like brightness.</p>`,
  },
];
