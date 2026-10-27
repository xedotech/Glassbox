'use strict';
// Hides obvious secrets (API keys, access tokens) in anything the interface shows.
// Works on serialised JSON: every pattern is made only of characters that never need
// escaping in JSON, so replacing a match can't break the JSON around it.
const PATTERNS = [
  /\bsk-(?:ant-|proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{20,}/g, // Anthropic, OpenAI, OpenRouter
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{40,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google API key
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\b(?:sk|rk|pk)_live_[A-Za-z0-9]{20,}/g, // Stripe live keys
  /\bglpat-[A-Za-z0-9_-]{20,}/g, // GitLab
  /\bhf_[A-Za-z0-9]{30,}/g, // Hugging Face
];

function maskText(s) {
  let out = String(s);
  for (const re of PATTERNS) out = out.replace(re, (m) => `${m.slice(0, 6)}…[hidden]`);
  return out;
}

// JSON text of `value` with secrets hidden.
function maskedJson(value) { return maskText(JSON.stringify(value)); }

module.exports = { maskText, maskedJson };
