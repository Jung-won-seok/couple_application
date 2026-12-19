// A public URL contains only a language. No account access, uploads or persistence.
(() => {
  if (
    navigator.standalone ||
    matchMedia("(display-mode: standalone)").matches
  ) {
    location.replace("/");
    return;
  }
  const ru = new URLSearchParams(location.search).get("lang") === "ru";
  document.documentElement.lang = ru ? "ru" : "ko";
  const input = document.getElementById("file");
  const button = document.getElementById("choose");
  const steps = document.getElementById("steps");
  const preview = document.getElementById("preview");
  const status = document.getElementById("status");
  const link = document.createElement("link");
  link.rel = "apple-touch-icon";
  link.sizes.value = "180x180";
  link.type = "image/png";
  let revision = 0;
  function reset() {
    revision++;
    input.value = "";
    link.remove();
    link.removeAttribute("href");
    preview.src = "/apple-touch-icon.png";
    status.textContent = "";
    steps.hidden = true;
    button.disabled = false;
  }
  window.addEventListener("pagehide", reset);
  button.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    reset();
    const current = revision;
    button.disabled = true;
    const url = URL.createObjectURL(file);
    try {
      // Only the exported square PNG is needed. Reject oversized headers before decoding.
      const header = new DataView(await file.slice(0, 24).arrayBuffer());
      const side = header.getUint32(16);
      if (
        file.size > 8 * 1024 * 1024 ||
        header.getUint32(0) !== 0x89504e47 ||
        header.getUint32(4) !== 0x0d0a1a0a ||
        header.getUint32(12) !== 0x49484452 ||
        ![180, 192, 512, 1024].includes(side) ||
        header.getUint32(20) !== side
      )
        throw Error();
      const img = new Image();
      img.src = url;
      await img.decode();
      if (revision !== current) return;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 180;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff6f3";
      ctx.fillRect(0, 0, 180, 180);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, 180, 180);
      const png = canvas.toDataURL("image/png");
      if (!png.startsWith("data:image/png;base64,")) throw Error();
      link.href = png;
      document.head.append(link);
      preview.src = png;
      steps.hidden = false;
      status.textContent = ru
        ? "Проверь значок в окне добавления"
        : "추가 창에서 사진을 확인해 주세요";
    } catch {
      if (revision === current)
        status.textContent = ru
          ? "Выбери PNG из 사잇날 (180, 192, 512 или 1024 пикселя)."
          : "사잇날에서 내려받은 PNG(180·192·512·1024px)를 선택해 주세요.";
    } finally {
      URL.revokeObjectURL(url);
      if (revision === current) button.disabled = false;
    }
  };
})();
