'use strict';
/* Generates src/logos/*.svg + src/logos/index.js from simple-icons.
   Usage: node tools/gen-logos.js */
const fs = require('fs');
const path = require('path');
const si = require('simple-icons');

const OUT = path.join(__dirname, '..', 'src', 'logos');

// [simple-icon-slug, ...extra issuer aliases]
const BRANDS = [
  ['google', 'gmail', 'googlecom', 'googleinc', 'googleaccount'],
  ['facebook', 'fb', 'facebookcom'],
  ['meta', 'metaai'],
  ['instagram', 'insta'],
  ['whatsapp', 'wa'],
  ['telegram', 'tg'],
  ['x', 'twitter', 'xcom'],
  ['linkedin', 'linkedincom'],
  ['reddit', 'redditcom'],
  ['discord', 'discordapp'],
  ['slack'],
  ['pinterest'],
  ['snapchat', 'snap'],
  ['tiktok', 'bytedance'],
  ['youtube', 'yt'],
  ['twitch'],
  ['medium'],
  ['stackoverflow', 'so'],
  ['github', 'githubinc', 'gh'],
  ['gitlab'],
  ['bitbucket', 'atlassianbitbucket'],
  ['docker', 'dockerhub'],
  ['npm', 'npmjs'],
  ['vercel'],
  ['netlify'],
  ['digitalocean', 'do'],
  ['linode', 'akamaicloud'],
  ['hetzner'],
  ['cloudflare'],
  ['jetbrains'],
  ['visualstudiocode', 'vscode', 'vsc'],
  ['postman'],
  ['sentry'],
  ['microsoft', 'msft', 'microsoftcom'],
  ['microsoftazure', 'azure'],
  ['microsoftoutlook', 'outlook', 'office365', 'microsoft365'],
  ['onedrive'],
  ['salesforce'],
  ['hubspot'],
  ['atlassian', 'jira', 'confluence'],
  ['trello'],
  ['asana'],
  ['notion', 'notionhq'],
  ['figma'],
  ['canva'],
  ['airtable'],
  ['dropbox'],
  ['box'],
  ['googledrive', 'gdrive'],
  ['bitwarden'],
  ['1password', '1pw', 'onepassword'],
  ['lastpass'],
  ['dashlane'],
  ['nordvpn'],
  ['proton', 'protonmail', 'protonvpn', 'protonme'],
  ['tutanota'],
  ['keeper'],
  ['paypal'],
  ['venmo'],
  ['stripe'],
  ['coinbase'],
  ['binance'],
  ['okx', 'okcoin'],
  ['bybit'],
  ['kraken'],
  ['cryptocom', 'crypto'],
  ['revolut'],
  ['wise', 'transferwise'],
  ['robinhood'],
  ['tradingview'],
  ['klarna'],
  ['adyen'],
  ['amazon', 'amazoncom', 'aws', 'amazonwebservices'],
  ['ebay'],
  ['etsy'],
  ['shopify'],
  ['alibaba'],
  ['aliexpress'],
  ['walmart'],
  ['target'],
  ['rakuten'],
  ['uber'],
  ['lyft'],
  ['airbnb'],
  ['bookingdotcom', 'booking'],
  ['expedia'],
  ['netflix'],
  ['spotify'],
  ['disneyplus', 'disney'],
  ['hbomax', 'max'],
  ['primevideo', 'amazonprime', 'prime'],
  ['soundcloud'],
  ['audible'],
  ['adobe', 'adobeacrobatreader', 'acrobat'],
  ['zoom'],
  ['signal'],
  ['wechat'],
  ['skype'],
  ['yahoo', 'yahoomail'],
  ['fastmail'],
  ['mailchimp'],
  ['sendgrid'],
  ['steam', 'steampowered'],
  ['playstation', 'psn', 'ps5'],
  ['xbox', 'xboxone', 'microsoftxbox'],
  ['nintendo'],
  ['roblox'],
  ['riotgames', 'leagueoflegends', 'valorant'],
  ['epicgames', 'fortnite', 'unrealengine'],
  ['wordpress'],
  ['godaddy'],
  ['namecheap'],
  ['squarespace'],
  ['wix'],
  ['ghost'],
  ['openai', 'chatgpt'],
  ['anthropic', 'claude'],
  ['perplexity'],
  ['huggingface'],
  ['kaggle'],
  ['miro'],
  ['zoom', 'zoomus'],
  ['calendly'],
  ['loom'],
  ['grammarly'],
  ['duolingo'],
  ['coursera'],
  ['spotify', 'spotifypremium'],
  ['apple', 'appleid', 'icloud', 'applecom'],
  ['icloud'],
  ['spotify'],
  ['pcloud'],
  ['protondrive'],
  ['twilio'],
  ['sendinblue', 'brevo'],
  ['auth0'],
  ['onelogin'],
  ['yubico', 'yubikey'],
  ['kraken'],
  ['uphold'],
  ['localbitcoins'],
  ['hashicorp', 'terraform'],
  ['grafana'],
  ['datadog'],
  ['newrelic'],
  ['splunk'],
  ['elastic', 'elasticsearch'],
  ['mongodb'],
  ['redis', 'redislabs'],
  ['supabase'],
  ['firebase'],
  ['netlify'],
  ['gatsby', 'gatsb'],
  ['heroku'],
  ['railway'],
  ['render'],
  ['flyio'],
  ['deno', 'denoland'],
  ['cloudflareworkers'],
  ['namecom'],
  ['googlepay', 'gpay'],
  ['applepay'],
  ['samsungpay'],
  ['cashapp'],
  ['zelle'],
  ['chime'],
  ['monzo'],
  ['n26'],
  ['webull'],
  ['etoro'],
  ['kucoin'],
  ['gateio'],
  ['huobi'],
  ['bitget'],
  ['opensea'],
  ['blur'],
  ['metamask'],
  ['phantom'],
  ['trustwallet'],
  ['guilded'],
  ['microsoftteams', 'teams'],
  ['codeberg'],
  ['sourceforge'],
  ['vultr'],
  ['scaleway'],
  ['ovh', 'ovhcloud'],
  ['mailfence'],
  ['posteo'],
  ['authy', 'twilioauthy'],
  ['enpass'],
  ['roboform'],
  ['expressvpn'],
  ['surfshark'],
  ['windscribe'],
  ['mullvad'],
  ['threads'],
  ['tumblr'],
  ['flickr'],
  ['nytimes'],
  ['wsj'],
  ['economist'],
  ['substack'],
  ['forbes'],
  ['bloomberg'],
  ['reuters'],
  ['apnews'],
  ['bbc'],
  ['cnn'],
  ['foxnews'],
  ['sky'],
  ['channel4'],
  ['guardian'],
  ['spiegel'],
  ['lemonde'],
  ['elpais'],
  ['zeit'],
  ['handelsblatt'],
  ['faz'],
  ['sueddeutsche'],
  ['udemy'],
  ['edx'],
  ['okta'],
  ['mega'],
  ['bitpay'],
  ['paxful'],
  ['terraform']
];

// extra alias → slug pairs when the alias is not itself a slug. Only names for
// the same company or product: a brand with no icon gets the monogram, never
// another brand's logo. Applied only where an alias is still unclaimed.
const EXTRA_ALIASES = {
  googleauthenticator: 'google',
  twilioauthy: 'authy',
  microsoftauthenticator: 'microsoft',
  gdrive: 'googledrive',
  prime: 'primevideo',
  amazonprime: 'primevideo',
  teams: 'microsoftteams',
  microsoftteams: 'microsoft',
  office: 'microsoft',
  office365: 'microsoftoutlook',
  microsoft365: 'microsoftoutlook',
  skype: 'microsoft',
  wa: 'whatsapp',
  fb: 'facebook',
  insta: 'instagram',
  snap: 'snapchat',
  yt: 'youtube',
  gh: 'github',
  aws: 'amazon',
  amazonaws: 'amazon',
  gpay: 'google',
  googlepay: 'google',
  applepay: 'apple',
  chatgpt: 'openai',
  claude: 'anthropic',
  psn: 'playstation',
  ps5: 'playstation',
  yubikey: 'yubico',
  elasticsearch: 'elastic',
  redislabs: 'redis',
  terraform: 'hashicorp',
  denoland: 'deno',
  kaggle: 'google',
  spotifypremium: 'spotify',
  max: 'hbomax',
  acrobat: 'adobe',
  zoomus: 'zoom',
  brevo: 'sendinblue'
};

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) {
    if (f.endsWith('.svg') || f === 'index.js') fs.unlinkSync(path.join(OUT, f));
  }

  const index = {};
  let written = 0;
  const missing = [];
  const bySlug = Object.fromEntries(
    Object.values(si).filter((v) => v && v.slug).map((v) => [v.slug, v])
  );

  const found = [];
  for (const entry of BRANDS) {
    const [slug, ...aliases] = entry;
    const icon = bySlug[slug];
    if (!icon || !icon.path) {
      missing.push(slug);
      continue;
    }
    if (found.some((f) => f.icon === icon)) {
      found.find((f) => f.icon === icon).aliases.push(...aliases);
      continue;
    }
    found.push({ icon, aliases });
    const hex = (icon.hex || '000000').replace('#', '');
    const svg = `<svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="#${hex}"><title>${icon.title}</title><path d="${icon.path}"/></svg>\n`;
    fs.writeFileSync(path.join(OUT, `${icon.slug}.svg`), svg);
    written++;
  }

  // A brand's own slug and title always point at its own logo; aliases and
  // extras only fill names nothing has claimed yet.
  const claim = (name, slug) => {
    const k = norm(name);
    if (k && !(k in index)) index[k] = slug;
  };
  for (const { icon } of found) index[norm(icon.slug)] = icon.slug;
  for (const { icon } of found) claim(icon.title, icon.slug);
  for (const { icon, aliases } of found) aliases.forEach((a) => claim(a, icon.slug));
  for (const [alias, slug] of Object.entries(EXTRA_ALIASES)) {
    if (fs.existsSync(path.join(OUT, `${slug}.svg`))) claim(alias, slug);
  }

  fs.writeFileSync(
    path.join(OUT, 'index.js'),
    `window.KEYRING_LOGOS=${JSON.stringify(index)};\n`
  );
  console.log(`wrote ${written} logos, ${Object.keys(index).length} aliases`);
  if (missing.length) console.log('missing slugs:', missing.join(', '));
}

main();
