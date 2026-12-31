const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

export function parseSingleTestEmail(raw) {
  if (raw == null) {
    throw new Error('BREVO_TEST_EMAIL is missing.');
  }
  if (typeof raw !== 'string') {
    throw new Error('BREVO_TEST_EMAIL must be a single email address.');
  }

  const value = raw.trim();
  if (!value) {
    throw new Error('BREVO_TEST_EMAIL is empty.');
  }
  if (/[,;]/.test(value) || /\s/.test(value) || value.includes('|')) {
    throw new Error('BREVO_TEST_EMAIL must contain exactly one email address.');
  }
  if ((value.match(/@/g) || []).length !== 1) {
    throw new Error('BREVO_TEST_EMAIL must contain exactly one email address.');
  }
  if (value.length > 254 || !EMAIL_PATTERN.test(value)) {
    throw new Error('BREVO_TEST_EMAIL is invalid.');
  }
  return value;
}

export function requireApiKey(raw) {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) {
    throw new Error('BREVO_API_KEY is missing or empty.');
  }
  if (typeof raw !== 'string') {
    throw new Error('BREVO_API_KEY is missing or empty.');
  }
  return raw.trim();
}

export function readTestDeliveryConfig(env = process.env) {
  return {
    apiKey: requireApiKey(env.BREVO_API_KEY),
    testEmail: parseSingleTestEmail(env.BREVO_TEST_EMAIL),
  };
}

export function redactSecrets(text, env = process.env) {
  let output = String(text ?? '');
  const secrets = [env.BREVO_API_KEY, env.BREVO_TEST_EMAIL]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
  for (const secret of secrets) {
    output = output.split(secret).join('[redacted]');
  }
  return output;
}
