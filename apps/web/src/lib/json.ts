/** BigInt to decimal string, so wallet output can go to the Sworn service as plain JSON. */
export const plainJson = <T>(value: T): unknown => JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
