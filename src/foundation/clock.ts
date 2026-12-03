export function now(): string {
  const fake = process.env.PRINCIPLES_FAKE_NOW;
  if (fake !== undefined && fake !== '') return fake;
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}
