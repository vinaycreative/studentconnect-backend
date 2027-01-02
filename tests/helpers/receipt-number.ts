export function receiptNumberPatternForIssuedAt(issuedAt: string): RegExp {
  const timestamp = new Date(issuedAt);
  if (Number.isNaN(timestamp.getTime())) throw new Error('Receipt issued_at must be a valid timestamp');
  return new RegExp(`^RCP-${timestamp.getUTCFullYear()}-\\d{6}$`);
}
