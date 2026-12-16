import { readFile } from "node:fs/promises";

export async function connectionOptions() {
  const address = process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233";
  const apiKey = process.env.TEMPORAL_API_KEY;
  const cert = process.env.TEMPORAL_TLS_CERT;
  const key = process.env.TEMPORAL_TLS_KEY;
  const ca = process.env.TEMPORAL_TLS_CA;
  if (Boolean(cert) !== Boolean(key)) throw Error("TEMPORAL_TLS_CERT and TEMPORAL_TLS_KEY must be configured together");
  const clientCertPair = cert && key ? { crt: await readFile(cert), key: await readFile(key) } : undefined;
  const tls = process.env.TEMPORAL_TLS === "1" || apiKey || ca || clientCertPair
    ? { clientCertPair, serverRootCACertificate: ca ? await readFile(ca) : undefined }
    : false;
  return { address, tls, apiKey };
}
