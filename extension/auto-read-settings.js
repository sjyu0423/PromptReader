export function autoReadEnabled(provider, preferences = {}) {
  const setting = preferences?.[provider.id];
  return typeof setting === 'boolean' ? setting : provider.billing === 'local';
}
