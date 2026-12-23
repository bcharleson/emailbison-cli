/** The tool groups, from harmless to most powerful. */
export const GROUPS = ['read', 'change', 'send', 'delete', 'admin'];

export const MIN_PASSWORD = 20;
export const MIN_AGENT_KEY = 32;

/**
 * Reads the host's settings. Problems name the setting, never its value.
 * @param {Record<string, string | undefined>} env
 */
export function readConfig(env) {
  const get = (/** @type {string} */ name) => env[name]?.trim() ?? '';
  const problems = [];

  const apiKey = get('EMAILBISON_API_KEY');
  if (!apiKey) problems.push('EMAILBISON_API_KEY is missing.');

  let baseUrl = '';
  try {
    const url = new URL(get('EMAILBISON_BASE_URL'));
    if (url.protocol !== 'https:' && !isLoopback(url.hostname)) throw new Error('not https');
    baseUrl = url.origin;
  } catch {
    problems.push('EMAILBISON_BASE_URL must be your EmailBison address, starting with https://.');
  }

  const password = get('CONNECTOR_PASSWORD');
  if (password.length < MIN_PASSWORD) {
    problems.push(`CONNECTOR_PASSWORD must be at least ${MIN_PASSWORD} characters.`);
  }

  const agentKey = get('CONNECTOR_AGENT_KEY');
  if (agentKey && agentKey.length < MIN_AGENT_KEY) {
    problems.push(`CONNECTOR_AGENT_KEY must be at least ${MIN_AGENT_KEY} characters, or left out.`);
  }

  const asked = list(get('CONNECTOR_ALLOW')).map((g) => g.toLowerCase());
  const unknown = asked.filter((g) => !GROUPS.includes(g));
  if (unknown.length) problems.push(`CONNECTOR_ALLOW can only hold: ${GROUPS.join(', ')}.`);
  // Reading is always on. Everything else is off until the owner names it.
  const allow = GROUPS.filter((g) => g === 'read' || asked.includes(g));

  let publicUrl = '';
  if (get('CONNECTOR_URL')) {
    try {
      publicUrl = new URL(get('CONNECTOR_URL')).origin;
    } catch {
      problems.push('CONNECTOR_URL must be a full address, or left out.');
    }
  }

  return {
    problems, apiKey, baseUrl, password, agentKey, allow, publicUrl,
    extraCallbacks: list(get('CONNECTOR_EXTRA_CALLBACKS')),
  };
}

export function isLoopback(/** @type {string} */ hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function list(/** @type {string} */ value) {
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}
