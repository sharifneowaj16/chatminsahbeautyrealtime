import crypto from 'crypto'

export function timingSafeEqualText(
  left: string | string[] | undefined | null,
  right: string | undefined | null
): boolean {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false
  }
  const a = left.trim()
  const b = right.trim()
  if (!a || !b) {
    return false
  }
  const leftDigest = crypto.createHash('sha256').update(a).digest()
  const rightDigest = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(leftDigest, rightDigest)
}

export function verifyFacebookSignature(
  rawBody: Buffer,
  signatureHeader: string | string[] | undefined,
  appSecret: string | undefined
): boolean {
  if (!appSecret || !appSecret.trim()) {
    return false
  }
  if (!signatureHeader || Array.isArray(signatureHeader)) {
    return false
  }

  const [algo, receivedHash] = signatureHeader.split('=')
  if (algo !== 'sha256' || !receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash)) {
    return false
  }

  try {
    const expectedHash = crypto
      .createHmac('sha256', appSecret.trim())
      .update(rawBody)
      .digest('hex')

    return crypto.timingSafeEqual(
      Buffer.from(receivedHash, 'hex'),
      Buffer.from(expectedHash, 'hex')
    )
  } catch {
    return false
  }
}
