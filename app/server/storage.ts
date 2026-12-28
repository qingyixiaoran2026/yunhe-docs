// 对象存储适配层：优先用 R2；没有 R2 时退回 Cloudflare KV（免费额度，无需绑卡）。
export type StoredObject = {
  body: ReadableStream | null;
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
  size: number;
};

export type ObjectStoreGetOptions = {
  range?: { offset: number; length: number };
};

export type ObjectStore = {
  put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string, options?: ObjectStoreGetOptions): Promise<StoredObject | null>;
  delete(keys: string | string[]): Promise<void>;
};

async function toArrayBuffer(value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob): Promise<ArrayBuffer> {
  if (value instanceof ReadableStream) return new Response(value).arrayBuffer();
  if (value instanceof Blob) return value.arrayBuffer();
  if (typeof value === "string") return new TextEncoder().encode(value).buffer as ArrayBuffer;
  if (value instanceof ArrayBuffer) return value;
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
}

export function createKvObjectStore(kv: KVNamespace): ObjectStore {
  return {
    async put(key, value, options) {
      const data = await toArrayBuffer(value);
      await kv.put(key, data, { metadata: { contentType: options?.httpMetadata?.contentType || "application/octet-stream" } });
    },
    async get(key, options) {
      const result = await kv.getWithMetadata(key, "arrayBuffer");
      if (!result.value) return null;
      const full = result.value;
      const metadata = result.metadata as { contentType?: string } | null;
      const range = options?.range;
      const data = range
        ? full.slice(
            Math.max(0, range.offset),
            Math.min(full.byteLength, Math.max(0, range.offset) + Math.max(0, range.length)),
          )
        : full;
      return {
        body: new Response(data).body,
        arrayBuffer: async () => data,
        httpMetadata: { contentType: metadata?.contentType || "application/octet-stream" },
        size: full.byteLength,
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) await kv.delete(key);
    },
  };
}

export function resolveObjectStore(targetEnv: { BUCKET?: R2Bucket; KV?: KVNamespace }): ObjectStore | null {
  if (targetEnv.BUCKET) return targetEnv.BUCKET as unknown as ObjectStore;
  if (targetEnv.KV) return createKvObjectStore(targetEnv.KV);
  return null;
}
