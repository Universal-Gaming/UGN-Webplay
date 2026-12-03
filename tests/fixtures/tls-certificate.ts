import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'

// Ephemeral test-only certificate: no private key is written to disk or committed.
export function temporaryTlsCertificate(names: readonly string[]): {key: string; cert: string} {
  function der(tag: number, ...parts: Buffer[]): Buffer {
    const bytes = Buffer.concat(parts)
    let length: Buffer
    if (bytes.length < 128) length = Buffer.from([bytes.length])
    else { const digits: number[] = []; let value = bytes.length; while (value) { digits.unshift(value & 255); value >>>= 8 } length = Buffer.from([128 | digits.length, ...digits]) }
    return Buffer.concat([Buffer.from([tag]), length, bytes])
  }
  const seq = (...parts: Buffer[]) => der(0x30, ...parts)
  function oid(text: string): Buffer {
    const values = text.split('.').map(Number); const bytes = [40 * values[0]! + values[1]!]
    for (const value of values.slice(2)) { const digits = [value & 127]; let remaining = value >>> 7; while (remaining) { digits.unshift(128 | (remaining & 127)); remaining >>>= 7 } bytes.push(...digits) }
    return der(6, Buffer.from(bytes))
  }
  const pair = generateKeyPairSync('ec', {namedCurve: 'prime256v1'})
  const algorithm = seq(oid('1.2.840.10045.4.3.2'))
  const name = seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(names[0]!)))))
  let serialBytes = randomBytes(16)
  while (serialBytes.length > 1 && serialBytes[0] === 0) serialBytes = serialBytes.subarray(1)
  const serial = der(2, serialBytes[0]! & 128 ? Buffer.concat([Buffer.from([0]), serialBytes]) : serialBytes)
  const validity = seq(der(0x17, Buffer.from('200101000000Z')), der(0x18, Buffer.from('20500101000000Z')))
  const san = seq(oid('2.5.29.17'), der(4, seq(...names.map(host => der(0x82, Buffer.from(host))))))
  const tbs = seq(der(0xa0, der(2, Buffer.from([2]))), serial, algorithm, name, validity, name,
    pair.publicKey.export({format: 'der', type: 'spki'}), der(0xa3, seq(san)))
  const certificate = seq(tbs, algorithm, der(3, Buffer.concat([Buffer.from([0]), sign('sha256', tbs, pair.privateKey)])))
  const encoded = certificate.toString('base64').match(/.{1,64}/g)!.join('\n')
  return {key: pair.privateKey.export({format: 'pem', type: 'pkcs8'}).toString(), cert: `-----BEGIN CERTIFICATE-----\n${encoded}\n-----END CERTIFICATE-----\n`}
}
