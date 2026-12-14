'use strict';
// Turns server names into services people recognize, with a one line "what is this".

const S = (name, what, domains, kind = 'site') => ({ name, what, domains, kind });

const CATALOG = [
  S('YouTube', 'Videos. Streams the video while you watch.', ['youtube.com', 'googlevideo.com', 'ytimg.com', 'youtube-nocookie.com', 'yt3.ggpht.com', 'youtubei.googleapis.com', 'youtu.be']),
  S('Messenger', 'Chat. Keeps a line open so new messages arrive instantly.', ['messenger.com', 'edge-chat.facebook.com']),
  S('Facebook', 'Social feed, photos and videos.', ['facebook.com', 'fbcdn.net', 'fbsbx.com']),
  S('Instagram', 'Photos, reels and messages.', ['instagram.com', 'cdninstagram.com']),
  S('WhatsApp', 'Chat and calls.', ['whatsapp.com', 'whatsapp.net']),
  S('Gmail', 'Your email.', ['mail.google.com', 'gmail.com', 'mail-ads.google.com']),
  S('Google Docs', 'Documents, sheets and slides.', ['docs.google.com', 'docs.googleusercontent.com']),
  S('Google Drive', 'Your files in the cloud.', ['drive.google.com', 'drive-thirdparty.googleusercontent.com']),
  S('Google Calendar', 'Your calendar.', ['calendar.google.com']),
  S('Google Meet', 'Video calls.', ['meet.google.com']),
  S('Google Maps', 'Maps and directions.', ['maps.google.com', 'maps.googleapis.com', 'maps.gstatic.com']),
  S('Google Search', 'Searching the web.', ['www.google.com', 'google.com', 'suggestqueries.google.com']),
  S('Reddit', 'Posts and comments.', ['reddit.com', 'redd.it', 'redditmedia.com', 'redditstatic.com']),
  S('X', 'Posts and timeline.', ['x.com', 'twitter.com', 'twimg.com']),
  S('LinkedIn', 'Jobs and professional network.', ['linkedin.com', 'licdn.com']),
  S('GitHub', 'Code and repositories.', ['github.com', 'githubusercontent.com', 'github.io', 'githubassets.com']),
  S('Netflix', 'Shows and movies.', ['netflix.com', 'nflxvideo.net', 'nflxso.net', 'nflximg.net', 'nflxext.com']),
  S('Spotify', 'Music and podcasts.', ['spotify.com', 'scdn.co', 'spotifycdn.com']),
  S('Discord', 'Chat and voice.', ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media']),
  S('Slack', 'Work chat.', ['slack.com', 'slack-edge.com', 'slack-msgs.com', 'slack-imgs.com']),
  S('Claude', 'AI assistant.', ['claude.ai', 'anthropic.com']),
  S('ChatGPT', 'AI assistant.', ['chatgpt.com', 'openai.com', 'oaistatic.com', 'oaiusercontent.com']),
  S('Twitch', 'Live streams.', ['twitch.tv', 'ttvnw.net', 'jtvnw.net']),
  S('TikTok', 'Short videos.', ['tiktok.com', 'tiktokcdn.com', 'tiktokv.com', 'byteoversea.com']),
  S('Amazon', 'Shopping.', ['amazon.com', 'media-amazon.com', 'ssl-images-amazon.com']),
  S('Zoom', 'Video calls.', ['zoom.us', 'zoom.com']),
  S('Microsoft Teams', 'Work chat and calls.', ['teams.microsoft.com', 'teams.live.com']),
  S('Outlook', 'Email and calendar.', ['outlook.office.com', 'outlook.live.com', 'outlook.office365.com']),
  S('Notion', 'Notes and docs.', ['notion.so', 'notion.com']),
  S('Figma', 'Design.', ['figma.com']),
  S('Wikipedia', 'Encyclopedia.', ['wikipedia.org', 'wikimedia.org']),
  S('TryHackMe', 'Security training.', ['tryhackme.com']),
  S('Splunk', 'Security logs and search.', ['splunk.com', 'splunkcloud.com']),
  S('Tailscale control', 'Tailscale\'s own servers. They tell your devices how to find each other, and relay traffic when a direct path is blocked.', ['controlplane.tailscale.com', 'login.tailscale.com', 'log.tailscale.io', 'log.tailscale.com', 'derp.tailscale.com', 'tailscale.com', 'tailscale.io']),
  S('Apple services', 'iCloud, notifications, updates and other Apple features.', ['apple.com', 'icloud.com', 'icloud-content.com', 'apple-cloudkit.com', 'mzstatic.com', 'cdn-apple.com', 'aaplimg.com', 'apple-dns.net', 'push.apple.com'], 'system'),
  S('Ads and trackers', 'Advertising and analytics companies that pages load. They learn what you look at.', [
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com', 'googletagmanager.com', 'googletagservices.com',
    'adservice.google.com', 'facebook.net', 'scorecardresearch.com', 'adnxs.com', 'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com',
    'amazon-adsystem.com', 'hotjar.com', 'segment.io', 'segment.com', 'mixpanel.com', 'doubleverify.com', 'adsrvr.org', 'quantserve.com',
    'pubmatic.com', 'rubiconproject.com', 'moatads.com', 'branch.io', 'app-measurement.com', 'clarity.ms', 'bing.com/bat', 'tiktokw.us',
    'ads-twitter.com', 'ads.linkedin.com', 'analytics.tiktok.com', 'demdex.net', 'omtrdc.net', 'chartbeat.com', 'newrelic.com', 'nr-data.net',
  ], 'ads'),
  S('Browser background', 'The browser itself: updates, sync, sign in and safe browsing checks.', [
    'clients1.google.com', 'clients2.google.com', 'clients4.google.com', 'clients6.google.com', 'clientservices.googleapis.com',
    'update.googleapis.com', 'safebrowsing.googleapis.com', 'optimizationguide-pa.googleapis.com', 'content-autofill.googleapis.com',
    'accounts.google.com', 'chromewebstore.googleapis.com', 'android.clients.google.com', 'brave.com', 'bravesoftware.com', 'brave-core-ext.s3.brave.com',
    'msedge.net', 'edge.microsoft.com', 'smartscreen.microsoft.com', 'arc.net', 'firefox.com', 'mozilla.net', 'mozilla.com',
  ], 'background'),
  S('Shared web resources', 'Fonts, code and images that many websites share.', [
    'gstatic.com', 'googleapis.com', 'fonts.googleapis.com', 'cloudflare.com', 'cdnjs.cloudflare.com', 'jsdelivr.net', 'unpkg.com',
    'akamaized.net', 'akamaihd.net', 'cloudfront.net', 'fastly.net', 'fastly.com', 'jquery.com', 'bootstrapcdn.com', 'cloudflareinsights.com',
  ], 'shared'),
];

// longest suffix wins, so "mail.google.com" beats "google.com"
const INDEX = [];
for (const s of CATALOG) for (const d of s.domains) INDEX.push([d.toLowerCase(), s]);
INDEX.sort((a, b) => b[0].length - a[0].length);

function serviceOf(host) {
  if (!host) return null;
  host = String(host).toLowerCase().replace(/\.$/, '');
  for (const [d, s] of INDEX) if (host === d || host.endsWith('.' + d)) return s;
  return null;
}

// What common apps and macOS parts are, in a few words.
const APP_WHAT = {
  'Google Chrome': 'Web browser.', 'Brave Browser': 'Web browser.', 'Safari': 'Web browser.', 'Microsoft Edge': 'Web browser.', 'Arc': 'Web browser.', 'Firefox': 'Web browser.',
  'Spotify': 'Music and podcasts.', 'Slack': 'Work chat.', 'Discord': 'Chat and voice.', 'Zoom': 'Video calls.', 'zoom.us': 'Video calls.', 'WhatsApp': 'Chat and calls.',
  'Mail': 'Apple email.', 'Messages': 'iMessage and texts.', 'Claude': 'AI assistant.', 'VS Code': 'Code editor.', 'Dropbox': 'File sync.', 'Splunk': 'Security log search.',
  'Tailscale': 'Private network (VPN). Links your own devices to each other securely.',
  'Microsoft Teams': 'Work chat and calls.', 'Notion': 'Notes and docs.', 'Figma': 'Design.', 'Steam': 'Games.', 'Telegram': 'Chat.',
};

// Never offered for cutting: they keep the Mac (or NetStrings, or your terminal) working.
const VITAL_APPS = new Set(['Finder', 'Dock', 'WindowServer', 'loginwindow', 'SystemUIServer', 'Control Center', 'ControlCenter', 'Terminal', 'iTerm2', 'iTerm', 'NetStrings', 'Electron', 'Spotlight', 'Notification Center', 'kernel_task', 'launchd']);
const BROWSERS = ['Google Chrome', 'Brave Browser', 'Microsoft Edge', 'Arc', 'Vivaldi', 'Chromium', 'Safari', 'Opera'];

module.exports = { CATALOG, serviceOf, APP_WHAT, VITAL_APPS, BROWSERS };
