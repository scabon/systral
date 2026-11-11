// Systral - parseur de flux SSE (Server-Sent Events) incrémental et pur.
// Reçoit du texte découpé arbitrairement (push), émet chaque ligne
// "data: …" complète via onData(dataString). Le marqueur [DONE] est
// laissé au soin de l'appelant.
// Utilisable en <script> classique (globalThis.SystralSse) et en Node.

function createSseParser(onData) {
  let buffer = "";
  return {
    push(chunkText) {
      buffer += chunkText;
      let sep;
      while ((sep = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, sep).trim();
        buffer = buffer.slice(sep + 1);
        if (!line.startsWith("data:")) continue;
        onData(line.slice(5).trim());
      }
    },
    // vide le tampon restant (fin de flux) : une dernière ligne sans \n
    end() {
      const line = buffer.trim();
      buffer = "";
      if (line.startsWith("data:")) onData(line.slice(5).trim());
    },
  };
}

const SystralSseApi = { createSseParser };
if (typeof module !== "undefined" && module.exports) module.exports = SystralSseApi;
if (typeof globalThis !== "undefined") globalThis.SystralSse = SystralSseApi;
