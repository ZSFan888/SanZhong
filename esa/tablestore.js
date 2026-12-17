import { md5 } from "@noble/hashes/legacy";

const encoder = new TextEncoder(),
  decoder = new TextDecoder();
const bytes = (value) =>
  typeof value === "string" ? encoder.encode(value) : value;
const concat = (...parts) => {
  parts = parts.map((p) =>
    typeof p === "number" ? Uint8Array.of(p) : bytes(p),
  );
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};
const int32 = (n) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
function varint(n) {
  n = BigInt(n);
  const result = [];
  if (n < 0) n = BigInt.asUintN(64, n);
  do {
    let value = Number(n & 127n);
    n >>= 7n;
    if (n) value |= 128;
    result.push(value);
  } while (n);
  return Uint8Array.from(result);
}
const num = (tag, n) => concat(varint(tag << 3), varint(n));
const field = (tag, value) => {
  value = bytes(value);
  return concat(varint((tag << 3) | 2), varint(value.length), value);
};
function fields(data) {
  let offset = 0;
  const result = new Map();
  function read() {
    let value = 0n,
      shift = 0n;
    for (;;) {
      if (offset >= data.length || shift > 63n) throw Error("Invalid protobuf");
      const b = data[offset++];
      value |= BigInt(b & 127) << shift;
      if (!(b & 128)) return Number(value);
      shift += 7n;
    }
  }
  while (offset < data.length) {
    const tag = read(),
      wire = tag & 7;
    let value;
    if (wire === 0) value = read();
    else if (wire === 2) {
      const length = read();
      value = data.subarray(offset, offset + length);
      offset += length;
    } else throw Error("Unsupported protobuf field");
    result.set(tag >> 3, value);
  }
  return result;
}
function crc(crcValue, data) {
  for (const b of data) {
    crcValue ^= b;
    for (let i = 0; i < 8; i++)
      crcValue = ((crcValue << 1) ^ (crcValue & 128 ? 7 : 0)) & 255;
  }
  return crcValue;
}
const variant = (value) => {
  const data = bytes(value);
  return concat(3, int32(data.length), data);
};
function cell(name, value) {
  const nameBytes = bytes(name),
    valueBytes = variant(value);
  const checksum = crc(crc(0, nameBytes), valueBytes);
  return {
    data: concat(
      3,
      4,
      int32(nameBytes.length),
      nameBytes,
      5,
      int32(valueBytes.length),
      valueBytes,
      10,
      checksum,
    ),
    checksum,
  };
}
export function encodeRow(key, attributes = {}) {
  const primary = cell("id", key);
  let checksum = crc(0, [primary.checksum]);
  const columns = Object.entries(attributes).map(([name, value]) => {
    const col = cell(name, value);
    checksum = crc(checksum, [col.checksum]);
    return col.data;
  });
  return concat(
    int32(0x75),
    1,
    primary.data,
    ...(columns.length ? [2, ...columns] : []),
    9,
    crc(checksum, [0]),
  );
}
export function decodeRow(data) {
  if (!data?.length) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== 0x75)
    throw Error("Invalid PlainBuffer header");
  let offset = 4,
    rowCrc = 0;
  const result = {};
  const sized = () => {
    const length = view.getUint32(offset, true);
    offset += 4;
    const b = data.subarray(offset, offset + length);
    offset += length;
    return b;
  };
  while (offset < data.length) {
    const tag = data[offset++];
    if (tag === 1 || tag === 2) continue;
    if (tag === 9) {
      if (data[offset] !== crc(rowCrc, [0]))
        throw Error("PlainBuffer row checksum mismatch");
      return result;
    }
    if (tag !== 3 || data[offset++] !== 4)
      throw Error("Invalid PlainBuffer cell");
    const name = sized();
    let checksum = crc(0, name);
    if (data[offset++] !== 5) throw Error("Missing cell value");
    const value = sized();
    checksum = crc(checksum, value);
    if (value[0] !== 3) throw Error("Expected string attribute");
    const size = new DataView(value.buffer, value.byteOffset + 1, 4).getUint32(
      0,
      true,
    );
    result[decoder.decode(name)] = decoder.decode(value.subarray(5, 5 + size));
    if (data[offset] === 7) {
      offset++;
      checksum = crc(checksum, data.subarray(offset, offset + 8));
      offset += 8;
    }
    if (data[offset++] !== 10 || data[offset++] !== checksum)
      throw Error("PlainBuffer cell checksum mismatch");
    rowCrc = crc(rowCrc, [checksum]);
  }
  throw Error("Incomplete PlainBuffer row");
}
function b64(data) {
  return btoa(Array.from(data, (b) => String.fromCharCode(b)).join(""));
}

export class TableStoreState {
  constructor({
    endpoint,
    instance,
    accessKeyId,
    accessKeySecret,
    table = "sanzhong",
    fetch: fetcher = globalThis.fetch,
  }) {
    const url = new URL(endpoint);
    if (
      url.protocol !== "https:" ||
      url.pathname !== "/" ||
      url.username ||
      url.password ||
      !/^[A-Za-z_][A-Za-z0-9_]{0,254}$/.test(table) ||
      !instance ||
      !accessKeyId ||
      !accessKeySecret
    )
      throw Error("请配置有效的阿里云表格存储连接信息。");
    Object.assign(this, {
      endpoint: url.origin,
      instance,
      accessKeyId,
      accessKeySecret,
      table,
      fetcher,
    });
  }
  async call(operation, body) {
    const headers = new Headers({
      "Content-Type": "application/x-protobuf",
      "x-ots-apiversion": "2015-12-31",
      "x-ots-date": new Date().toISOString(),
      "x-ots-instancename": this.instance,
      "x-ots-accesskeyid": this.accessKeyId,
      "x-ots-contentmd5": b64(md5(body)),
    });
    const canonical = [...headers]
      .filter(([name]) => name.startsWith("x-ots-"))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${v}`)
      .join("\n");
    const key = await crypto.subtle.importKey(
      "raw",
      bytes(this.accessKeySecret),
      { name: "HMAC", hash: "SHA-1" },
      false,
      ["sign"],
    );
    headers.set(
      "x-ots-signature",
      b64(
        new Uint8Array(
          await crypto.subtle.sign(
            "HMAC",
            key,
            bytes(`/${operation}\nPOST\n\n${canonical}\n`),
          ),
        ),
      ),
    );
    const response = await this.fetcher(`${this.endpoint}/${operation}`, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const result = new Uint8Array(await response.arrayBuffer());
    if (!response.ok) {
      let code = "OTSNetworkError";
      try {
        code = decoder.decode(fields(result).get(1));
      } catch {
        /* Non-protobuf upstream failure. */
      }
      const error = new Error(`表格存储请求失败：${code}`);
      error.code = code;
      error.status = 503;
      throw error;
    }
    return fields(result);
  }
  async ensure() {
    const pk = concat(field(1, "id"), num(2, 2)); // STRING primary key
    const meta = concat(field(1, this.table), field(2, pk));
    const capacity = field(1, concat(num(1, 0), num(2, 0)));
    const options = concat(num(1, -1), num(2, 1));
    try {
      await this.call(
        "CreateTable",
        concat(field(1, meta), field(2, capacity), field(3, options)),
      );
    } catch (error) {
      if (error.code !== "OTSObjectAlreadyExist") throw error;
    }
  }
  async read() {
    const response = await this.call(
      "GetRow",
      concat(field(1, this.table), field(2, encodeRow("state")), num(5, 1)),
    );
    const row = decodeRow(response.get(2));
    return row ? { revision: row.revision, data: JSON.parse(row.data) } : null;
  }
  async compareAndSwap(previous, data) {
    const revision = crypto.randomUUID();
    let condition = num(1, previous === null ? 2 : 1); // EXPECT_NOT_EXIST / EXPECT_EXIST
    if (previous !== null) {
      const single = concat(
        num(1, 1),
        field(2, "revision"),
        field(3, variant(previous)),
        num(4, 1),
        num(5, 1),
      );
      condition = concat(
        condition,
        field(2, concat(num(1, 1), field(2, single))),
      );
    }
    try {
      await this.call(
        "PutRow",
        concat(
          field(1, this.table),
          field(
            2,
            encodeRow("state", { revision, data: JSON.stringify(data) }),
          ),
          field(3, condition),
        ),
      );
      return true;
    } catch (error) {
      if (error.code === "OTSConditionCheckFail") return false;
      throw error;
    }
  }
}
