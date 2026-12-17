export async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "X-SanZhong": "1", ...options.headers },
  });
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("服务器暂时没有响应，请稍后重试。");
  }
  if (!response.ok) throw new Error(body.error || "操作没有成功，请稍后重试。");
  return body;
}

export function uploadFile(file, mime, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/uploads?name=${encodeURIComponent(file.name)}`);
    xhr.timeout = 10 * 60 * 1000;
    xhr.setRequestHeader("Content-Type", mime);
    xhr.setRequestHeader("X-SanZhong", "1");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let body;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        reject(new Error("上传服务暂时不可用，请稍后重试。"));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new Error(body.error || "上传失败，请重试。"));
    };
    xhr.onerror = () =>
      reject(new Error("网络连接中断，附件还在，可以再次发布。"));
    xhr.ontimeout = () => reject(new Error("上传超时，请检查网络后重试。"));
    xhr.send(file);
  });
}
