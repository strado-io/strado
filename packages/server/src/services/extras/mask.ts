// Hook commands come from real configs, and those hold tokens. Everything here
// runs before a command leaves the server. It errs toward hiding: a masked word
// that was harmless costs nothing, since the file itself is one click away.
const HIDDEN = '***';
const MAX_IN = 20_000;
const MAX_OUT = 4_000;

/** Names whose value is a secret: `GITHUB_TOKEN`, `--api-key`, `x-api-key`, `client_secret`. */
const NAME = String.raw`(?:[\w.-]{0,64}(?:token|secret|passw(?:or)?d|passphrase|api[-_.]?key|access[-_.]?key|private[-_.]?key|signing[-_.]?key|encryption[-_.]?key|license[-_.]?key|credentials?|cookie|webhook)s?[\w.-]{0,64}|(?:[\w.-]{0,64}[-_.])?(?:pass|pwd|pw|auth|key|sig|signature|jwt|pat))`;
/** A quoted string (plain or escaped inside another), or a bare word, with any
 * quoted bits stuck to it. A comma ends it only after a quote, as in JSON. */
const STUCK = String.raw`(?:"[^\s"]+"|'[^\s']+'|(?:\\[^"']|[^\s"'\\&;|<>,)}])+)*`;
const VALUE = String.raw`(?:(?:\\"[^"\\]*\\"|\\'[^'\\]*\\'|"(?:\\.|[^"\\])*"|'[^']*')${STUCK}|(?:\\[^"']|[^\s"'\\&;|<>)}])+${STUCK})`;

const ASSIGNED = new RegExp(String.raw`(?<![\w$])(-{0,2}${NAME}(?:\\?["'])?\s{0,4}[=:]\s{0,4})(${VALUE})`, 'gi');
/** `aws configure set aws_secret_access_key x`, `npm config set _authToken x`. */
const SET = new RegExp(String.raw`(\bset\s{1,4}["']?${NAME}["']?\s{1,4})(?!-)(${VALUE})`, 'gi');
const FLAG = new RegExp(String.raw`(?<![\w-])(--?${NAME}["']?\s{1,4})(?!-)(${VALUE})`, 'gi');

/** Shapes that are secrets wherever they stand. */
const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\beyJ[\w-]{8,}(?:\.[\w-]+){1,2}/g,
  /\b(?:sk|pk|rk|whsec|ghp|gho|ghu|ghs|ghr|glpat|npm|hf|xai|gsk|lin_api|shpat|dop_v1|sbp|figd|ntn)[-_][\w-]{12,}/g,
  /\bgithub_pat_\w{12,}/g,
  /\bxox[a-z]-[\w-]{8,}/g,
  /\b(?:AKIA|ASIA)[A-Z\d]{12,}/g,
  /\bAIza[\w-]{20,}/g,
  /\b[a-f\d]{32,}\b/gi,
];

/** `$TOKEN` and `$(pass show x)` name a secret without holding it. A default does: `${TOKEN:-abc}`. */
const isReference = (value: string): boolean => {
  const v = value.replace(/^\\?["']|\\?["']$/g, '');
  return v === '' || /^\$(?:\w+|\{\w+\})$/.test(v) || /^(?:\$\(|`)/.test(v);
};
const hide = (all: string, before: string, value: string): string => {
  if (isReference(value)) return all;
  // --max-tokens 4000, SECRET_FILE=/run/x: about a secret, not one.
  if (/tokens\W*$/i.test(before) && /^["']?\d{1,7}["']?$/.test(value)) return all;
  if (/[-_.]?(?:file|path|dir)(?:\\?["'])?\s*[=:]?\s*$/i.test(before) && !/:\/\//.test(value)) return all;
  const open = /^\\?["']/.exec(value)?.[0] ?? '';
  const quote = value.length > open.length && value.endsWith(open) ? open : '';
  return `${before}${quote}${HIDDEN}${quote}`;
};

export function maskSecrets(command: string): string {
  let s = command.slice(0, MAX_IN);
  // https://user:pass@host, https://token@host
  s = s.replace(/(\b[a-z][a-z\d+.-]{0,20}:\/\/)([^\s/@"'<>]{1,2000})@/gi, (all, scheme: string, who: string) => (isReference(who) ? all : `${scheme}${HIDDEN}@`));
  // Addresses that are themselves the password.
  s = s.replace(/(hooks\.slack(?:-gov)?\.com\/(?:services|workflows|triggers)\/|discord(?:app)?\.com\/api\/webhooks\/|api\.telegram\.org\/bot|outlook\.office(?:365)?\.com\/webhook\/|webhook\.office\.com\/webhookb2\/)[^\s"'\\]+/gi, `$1${HIDDEN}`);
  // "Authorization: Bearer x", and the scheme alone wherever it stands.
  s = s.replace(/((?:proxy-)?authorization\\?["']?\s{0,4}[:=]\s{0,4}\\?["']?(?:[a-z][\w-]{0,30}\s{1,4})?)([^\s"'\\]+)/gi, hide);
  s = s.replace(/(\bcookie\s{0,4}[:=]\s{0,4})([^"'\\\n]+)/gi, hide);
  s = s.replace(/(\b(?:bearer|basic)\s{1,4})([^\s"'\\]{6,})/gi, hide);
  // curl -u name:password, mysql -pPassword, sshpass -p password, redis-cli -a password, docker login -p password
  s = s.replace(/((?<![\w-])(?:-u|--user|--proxy-user)[\s=]{0,4}["']?[^\s"':]{0,200}:)([^\s"']+)/g, hide);
  s = s.replace(/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^|;&\n]{0,400}?\s-p)([^\s"']+|"[^"]*"|'[^']*')/g, hide);
  s = s.replace(/(\b(?:sshpass\s{1,4}-p|redis-cli\b[^|;&\n]{0,200}?\s-a|docker\s{1,4}login\b[^|;&\n]{0,200}?\s-p)\s{0,4})([^\s"']+|"[^"]*"|'[^']*')/g, hide);
  // curl -b name=value; without the = it names a file.
  s = s.replace(/(\bcurl\b[^|;&\n]{0,400}?\s-b\s{0,4})([^\s"'=]+=[^\s"']+|"[^"=]*=[^"]*"|'[^'=]*=[^']*')/g, hide);
  s = s.replace(ASSIGNED, (all, before: string, value: string) => (/^(?:-{0,2})(?:proxy-)?authorization/i.test(before) ? all : hide(all, before, value)));
  s = s.replace(FLAG, hide);
  s = s.replace(SET, hide);
  for (const shape of SHAPES) s = s.replace(shape, HIDDEN);
  // Anything else long and random enough to be a key: upper, lower and digits, unbroken.
  s = s.replace(/[A-Za-z\d_-]{24,}/g, (w) => (/[a-z]/.test(w) && /[A-Z]/.test(w) && (w.match(/\d/g)?.length ?? 0) >= 3 ? HIDDEN : w));
  return s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}…` : s;
}
