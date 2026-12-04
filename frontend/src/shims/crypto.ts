/** Tarayıcıda "crypto" modülü: yalnız Web Crypto. Node'un randomBytes'ı kullanılmaz (RNG @dm/crypto'da ayarlanır). */
const webCrypto = globalThis.crypto;
export default webCrypto;
export const getRandomValues = webCrypto.getRandomValues.bind(webCrypto);
export const subtle = webCrypto.subtle;
