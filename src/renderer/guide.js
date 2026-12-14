// The built in guide: plain words about what a string, a site or an app is.
// It works on every Mac, instantly, and needs nothing from the internet.

const OWNER_WHAT = [
  [/CloudFront/, 'Amazon CloudFront is a delivery network. Websites and apps rent it to send pictures, video and code from a server close to you, so it can be part of almost any site.'],
  [/Amazon Web Services/, 'Amazon Web Services is a cloud where thousands of companies run their apps, so the address alone doesn’t say which company this is.'],
  [/Akamai|Fastly/, 'This company runs a delivery network that many big websites rent to load faster, so it is usually part of a page you have open.'],
  [/Cloudflare/, 'Cloudflare sits in front of millions of websites to make them faster and safer, so it is usually part of a site you are using.'],
  [/^Google/, 'Google runs Search, YouTube, Gmail, Maps and the servers behind many other sites and ads.'],
  [/^Apple/, 'Apple runs iCloud, notifications, updates and other features your Mac uses all the time.'],
  [/^Meta/, 'Meta runs Facebook, Instagram, Messenger and WhatsApp.'],
  [/^Microsoft/, 'Microsoft runs Office, Outlook, Teams, GitHub tools and the Azure cloud.'],
  [/hosting/, 'This company rents out servers. Apps, small companies and personal projects use them.'],
  [/^Tailscale/, 'Tailscale runs the servers that help your devices find each other and relay traffic when a direct path is blocked.'],
];

const KIND_WHAT = {
  ads: 'These come from advertising and analytics companies. The pages you have open load them, and they learn what you look at. An ad blocker can stop most of them.',
  shared: 'These carry fonts, code and pictures that many websites share. They are a normal part of loading pages.',
  background: 'This is the browser looking after itself: checking for updates, syncing and checking sites are safe.',
  system: 'This is Apple’s own service, used by your Mac for things like iCloud, notifications and updates.',
};

const ownerLine = (owner) => (OWNER_WHAT.find(([re]) => re.test(owner || '')) || [])[1] || null;
const portLine = (s) => {
  const p = s.ports[0];
  return p ? `It uses port ${p.port}, the usual door for ${p.meaning}.` : '';
};
const privacyLine = (s) => ({
  secure: 'It is encrypted, so nobody in between can read what is sent.',
  plain: 'It is not encrypted, so someone on the same Wi Fi could read it. Avoid typing anything private on it.',
  local: 'It stays inside your own network.',
  unknown: 'NetStrings can’t tell if it is encrypted. Most modern apps are.',
}[s.category]);

export function explainStrand(s, mode) {
  const parts = [];
  const site = s.domain;
  if (s.live) parts.push(`This is live audio or video in ${s.app}, like a call, a meeting or a stream. It sends to several people or servers through one door, which is why there is no single address.`);
  else if (s.scope === 'carrier' && s.vitalWhy === 'vpn') parts.push(`This is another one of your own devices, reached privately through ${s.app}.`);
  else if (s.scope === 'local') parts.push(`${s.app} is talking to something in your own home or office network, like your router, a printer or another computer.`);
  else if (s.groupKind === 'ads') parts.push(`${site || 'This server'} is an advertising or tracking service. ${KIND_WHAT.ads}`);
  else if (s.groupKind && KIND_WHAT[s.groupKind] && s.groupKind !== 'site') parts.push(KIND_WHAT[s.groupKind]);
  else if (site) parts.push(`${s.app} is connected to ${site}${s.group && s.group !== site ? `, which is part of ${s.group}` : ''}.${s.groupWhat && s.groupKind === 'site' && s.groupWhat !== 'A website or online service.' ? ` ${s.groupWhat}` : ''}`);
  else if (s.owner) parts.push(`This server belongs to ${s.owner.replace(/\s*\(.*\)$/, '')}. ${ownerLine(s.owner) || ''}`.trim());
  else parts.push(`${s.app} is connected to a server NetStrings can’t name yet.${mode === 'regular' ? ' Turn on Advanced to see the real website name.' : ' Use Find owner below to look it up.'}`);
  const pl = portLine(s); if (pl && s.scope !== 'local' && !s.live) parts.push(pl);
  parts.push(privacyLine(s));
  return parts.filter(Boolean).join(' ');
}

export function explainGroup(app, g, strands, mode) {
  if (KIND_WHAT[g.kind]) return KIND_WHAT[g.kind];
  if (g.kind === 'local') return g.what;
  if (g.kind === 'unknown') {
    const owners = [...new Set(strands.map((s) => s.owner).filter(Boolean))];
    const known = owners.length ? ownerLine(owners[0]) : null;
    if (g.guessFor) return `These most likely belong to your ${g.guessFor.join(' and ')} ${g.guessFor.length === 1 ? 'tab' : 'tabs'}, since the same company runs ${g.guessFor.length === 1 ? 'it' : 'them'}. ${known || ''}`.trim();
    if (!known) return g.what;
    return `${known}${mode === 'regular' ? ' Turn on Advanced to see which website each one is for.' : ''}`;
  }
  const tabs = g.tabs.length ? ` You have ${g.tabs.length === 1 ? 'a tab' : `${g.tabs.length} tabs`} open for it, and closing ${g.tabs.length === 1 ? 'it' : 'them'} ends these strings.` : '';
  return `${g.name} in ${app.name}. ${g.what}${tabs}`;
}

export function explainApp(a, strands) {
  const places = [...new Set(a.groups.map((g) => g.name))].slice(0, 4);
  const where = places.length ? ` Right now it’s connected to ${places.join(', ')}.` : '';
  if (a.vitalWhy === 'vpn') return `${a.name} is a VPN. ${a.what}${where} Its strings to 100.x addresses are your own devices. Turn it off in the ${a.name} app, not here.`;
  if (a.vitalWhy === 'security') return `${a.name} is security software. ${a.what} NetStrings won’t cut it, so your protection stays on.`;
  if (a.vital) return `${a.name} is part of macOS. It keeps your Mac working, so its strings are normal.${where}`;
  if (a.browser) return `${a.name} is your web browser. Each website you have open, and the ads and helpers those pages load, makes its own strings.`;
  return `${a.name}: ${a.what}${where}`;
}

export function explainCore(t) {
  return `Your Mac has ${t.apps} ${t.apps === 1 ? 'app' : 'apps'} online. Every string is one app talking to one server. Most are normal: apps checking for messages, syncing and loading pages.`;
}

export const SPEED_WORDS = (rin, rout) => {
  const t = rin + rout;
  if (t < 1) return 'The connection is open, but nothing is being sent this second. Apps keep lines like this open so new messages and pages arrive instantly.';
  if (t < 200) return 'Just a trickle, like an app checking in to stay connected.';
  if (rin > rout * 3) return 'Mostly downloading, like a page, a picture or a video coming in.';
  if (rout > rin * 3) return 'Mostly uploading, like sending a file or backing something up.';
  return 'Data is moving both ways, like a chat, a call or a page loading.';
};
