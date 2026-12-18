//
//  hook.js
//  netflix-leaving-soon
//
//  Created by Daniel McFarlane on 18/10/2026
//
//  Intercepts fetch and XHR responses to find titles tagged "leaving.soon".
//

(function () {
  if (window.__nflxLeavingHooked) return;
  window.__nflxLeavingHooked = true;

  const DOM_DATA_ATTRIBUTE = "data-nflx-leaving";
  const ART_ATTRIBUTE = "data-nflx-leaving-art";
  const LEAVING_REGEX =
    /leaving(?:[.\s_-]|%2e|%20|\\+x2e|\\+u002e|\\+x20|\\+u0020)?soon/i;
  const BADGE_KEY_REGEX =
    /BADGE(?:\||\\+x7c|\\+u007c|%7c)leaving(?:[.\s_-]|%2e|%20|\\+x2e|\\+u002e|\\+x20|\\+u0020)?soon/gi;
  const ART_TOKEN_REGEX = /AAAA[A-Za-z0-9_-]{46,}/;
  const ENTITY_VALUE_REGEX = /(?:Video|Movie|Show|Series):(\d{5,10})(?:\D|$)/;
  const TITLE_TYPENAME_REGEX = /^(?:Video|Movie|Show|Series|Season)$/;
  const MAX_BADGE_STRING_LENGTH = 100;
  const MAX_TRAVERSAL_DEPTH = 80;
  const MAX_ARRAYBUFFER_BYTES = 5_000_000;

  const capturedTitles = new Map();
  const capturedArtTokens = new Set();
  let publishTimer = null;

  const publishToDOM = () => {
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => {
      try {
        document.documentElement.setAttribute(
          DOM_DATA_ATTRIBUTE,
          JSON.stringify([...capturedTitles.values()]),
        );
        document.documentElement.setAttribute(
          ART_ATTRIBUTE,
          JSON.stringify([...capturedArtTokens]),
        );
      } catch {}
    }, 100);
  };

  const isNumericId = (value) =>
    (typeof value === "string" || typeof value === "number") &&
    /^\d+$/.test(String(value));

  const extractVideoId = (node, parentKey) => {
    if (typeof parentKey === "string") {
      const parentMatch = parentKey.match(/^Video:(\d+)(?:_.*)?$/);
      if (parentMatch) return parentMatch[1];
    }

    if (node.__typename === "Video" && isNumericId(node.videoId ?? node.id)) {
      return String(node.videoId ?? node.id);
    }

    if (isNumericId(node.videoId)) return String(node.videoId);
    if (isNumericId(node.titleId)) return String(node.titleId);
    if (isNumericId(node.summary?.id)) return String(node.summary.id);

    for (const key of ["unifiedEntityId", "entityId", "id", "videoEntityId"]) {
      const entityMatch =
        typeof node[key] === "string" && node[key].match(ENTITY_VALUE_REGEX);
      if (entityMatch) return entityMatch[1];
    }

    if (TITLE_TYPENAME_REGEX.test(node.__typename || "") && isNumericId(node.id)) {
      return String(node.id);
    }

    return null;
  };

  const extractNodeTitle = (node, videoId) => {
    if (typeof node.title === "string" && node.title.length < 200) {
      return node.title;
    }

    const hasDisplayString =
      videoId &&
      typeof node.displayString === "string" &&
      node.displayString.length < 200;

    return hasDisplayString ? node.displayString : "";
  };

  const parseJsonPayload = (text) => {
    try {
      return JSON.parse(text);
    } catch {}

    // Strip anti-hijacking prefixes before the JSON payload
    const jsonStart = text.search(/[{[]/);
    if (jsonStart <= 0) return null;

    try {
      return JSON.parse(text.slice(jsonStart));
    } catch {
      return null;
    }
  };

  const captureBadgeArtTokens = (payloadText) => {
    // Badge artwork URLs share the same token as the card image src
    let hasNewArt = false;

    for (const badgeMatch of payloadText.matchAll(BADGE_KEY_REGEX)) {
      const searchWindow = payloadText.slice(
        badgeMatch.index,
        badgeMatch.index + 700,
      );
      const token = searchWindow.match(ART_TOKEN_REGEX)?.[0]?.slice(0, 50);

      if (token && !capturedArtTokens.has(token)) {
        capturedArtTokens.add(token);
        hasNewArt = true;
      }
    }

    return hasNewArt;
  };

  const scanPayload = (payloadText) => {
    if (typeof payloadText !== "string" || payloadText.length < 20) return;
    if (!LEAVING_REGEX.test(payloadText)) return;

    if (captureBadgeArtTokens(payloadText)) publishToDOM();

    const parsedPayload = parseJsonPayload(payloadText);
    if (!parsedPayload) return;

    const matchedTitles = [];

    const traverseNode = (node, parentKey, depth) => {
      if (depth > MAX_TRAVERSAL_DEPTH) return false;

      if (typeof node === "string") {
        return (
          node.length <= MAX_BADGE_STRING_LENGTH && LEAVING_REGEX.test(node)
        );
      }

      if (Array.isArray(node)) {
        let hasBadge = false;
        for (const item of node) {
          if (traverseNode(item, null, depth + 1)) hasBadge = true;
        }
        return hasBadge;
      }

      if (node === null || typeof node !== "object") return false;

      let hasBadge = false;
      for (const [key, value] of Object.entries(node)) {
        if (traverseNode(value, key, depth + 1)) hasBadge = true;
      }

      const videoId = extractVideoId(node, parentKey);
      const plainTitle =
        typeof node.title === "string" && node.title.length < 200
          ? node.title
          : "";
      const nodeTitle = plainTitle || extractNodeTitle(node, videoId);

      // Let badges propagate upwards until they reach their enclosing title node
      if (!videoId && !(plainTitle && hasBadge)) return hasBadge;

      if (hasBadge) {
        matchedTitles.push({ id: videoId || "", title: nodeTitle });
      }
      return false;
    };

    try {
      traverseNode(parsedPayload, null, 0);
    } catch {
      return;
    }

    let hasNewTitles = false;

    for (const { id, title } of matchedTitles) {
      const recordKey = id || `title:${title}`;
      const existingRecord = capturedTitles.get(recordKey);

      if (!existingRecord || (!existingRecord.title && title)) {
        capturedTitles.set(recordKey, {
          id,
          title: title || existingRecord?.title || "",
        });
        hasNewTitles = true;
      }
    }

    if (hasNewTitles) publishToDOM();
  };

  const extractXhrText = (xhr) => {
    switch (xhr.responseType) {
      case "":
      case "text":
        return xhr.responseText;
      case "json":
        return xhr.response ? JSON.stringify(xhr.response) : null;
      case "arraybuffer":
        return xhr.response && xhr.response.byteLength < MAX_ARRAYBUFFER_BYTES
          ? new TextDecoder().decode(xhr.response)
          : null;
      default:
        return null;
    }
  };

  const originalFetch = window.fetch;

  if (typeof originalFetch === "function") {
    window.fetch = function (...args) {
      const fetchPromise = originalFetch.apply(this, args);

      fetchPromise
        .then((response) => {
          const contentType = response.headers.get("content-type") || "";
          if (!/json|text|javascript|octet-stream/i.test(contentType)) return;

          response
            .clone()
            .text()
            .then(scanPayload)
            .catch(() => {});
        })
        .catch(() => {});

      return fetchPromise;
    };
  }

  const originalXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      try {
        const payloadText = extractXhrText(this);
        if (payloadText !== null) scanPayload(payloadText);
      } catch {}
    });

    return originalXhrSend.apply(this, args);
  };
})();