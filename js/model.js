//
//  model.js
//  netflix-leaving-soon
//
//  Created by Daniel McFarlane on 10/06/2025
//
//  Handles data extraction from the Netflix DOM and inline page scripts.
//

window.NFLX = window.NFLX || {};

window.NFLX.Model = (function () {
  const LEAVING_REGEX =
    /leaving(?:[.\s_-]|%2e|%20|\\+x2e|\\+u002e|\\+x20|\\+u0020)?soon/i;

  // Match BADGE|leaving.soon even when | or . are hex-, unicode- or URL-escaped
  const BADGE_KEY_REGEX =
    /BADGE(?:\||\\+x7c|\\+u007c|%7c)leaving(?:[.\s_-]|%2e|%20|\\+x2e|\\+u002e|\\+x20|\\+u0020)?soon/gi;
  const ART_TOKEN_REGEX = /AAAA[A-Za-z0-9_-]{46,}/;

  // Match entity definitions rather than references so each entity's fields stay isolated
  const ENTITY_DEFINITION_REGEX =
    /(?:\\x22|\\\\"|")([A-Za-z]+):(\d+)([^"\\]*?)(?:\\x22|\\\\"|")\s*:\s*\\{/g;
  const TITLE_URL_REGEX = /\/(?:watch|title)\/(\d+)|[?&]jbv=(\d+)/;

  const extractTitleFromRegion = (videoTextRegion) => {
    for (const titleMatch of videoTextRegion.matchAll(
      /"displayString":"((?:\\.|[^"\\])*)"/g,
    )) {
      let candidate;
      try {
        candidate = JSON.parse(`"${titleMatch[1]}"`);
      } catch {
        candidate = titleMatch[1];
      }

      if (!LEAVING_REGEX.test(candidate)) return candidate;
    }

    return null;
  };

  const readHookedTitles = () => {
    try {
      const rawInjectedData =
        document.documentElement.getAttribute("data-nflx-leaving");
      return rawInjectedData ? JSON.parse(rawInjectedData) : [];
    } catch {
      return [];
    }
  };

  const getLeavingSoonDetails = () => {
    const leavingSoonMap = new Map();

    for (const script of document.scripts) {
      const scriptText = script.textContent || "";
      if (!LEAVING_REGEX.test(scriptText)) continue;

      const entities = [];
      ENTITY_DEFINITION_REGEX.lastIndex = 0;
      let match;

      while ((match = ENTITY_DEFINITION_REGEX.exec(scriptText)) !== null) {
        entities.push({
          type: match[1],
          id: match[2],
          start: match.index + match[0].length,
          keyStart: match.index,
        });
      }

      for (let index = 0; index < entities.length; index++) {
        const entity = entities[index];
        if (entity.type !== "Video") continue;

        const nextEntityStart = entities[index + 1]?.keyStart ?? scriptText.length;
        const endIndex = Math.min(nextEntityStart, entity.start + 20000);
        const videoTextRegion = scriptText.slice(entity.start, endIndex);

        if (!LEAVING_REGEX.test(videoTextRegion)) continue;

        const videoTitle = extractTitleFromRegion(videoTextRegion);
        const existingRecord = leavingSoonMap.get(entity.id);

        leavingSoonMap.set(entity.id, {
          id: entity.id,
          title: existingRecord?.title || videoTitle || entity.id,
        });
      }
    }

    for (const item of readHookedTitles()) {
      if (!item?.id && !item?.title) continue;

      const mapKey = item.id || `title:${item.title}`;
      const existingRecord = leavingSoonMap.get(mapKey);

      leavingSoonMap.set(mapKey, {
        id: item.id || "",
        title: existingRecord?.title || item.title || item.id,
      });
    }

    return leavingSoonMap;
  };

  const extractArtTokenNearMatch = (text, matchIndex) => {
    const afterToken = text
      .slice(matchIndex, matchIndex + 1000)
      .match(ART_TOKEN_REGEX)?.[0]
      ?.slice(0, 50);

    if (afterToken) return afterToken;

    return (
      text
        .slice(Math.max(0, matchIndex - 700), matchIndex)
        .match(ART_TOKEN_REGEX)?.[0]
        ?.slice(0, 50) || null
    );
  };

  const getBadgeArtTokens = () => {
    const tokens = new Set();

    try {
      const rawHookTokens = document.documentElement.getAttribute(
        "data-nflx-leaving-art",
      );
      for (const token of rawHookTokens ? JSON.parse(rawHookTokens) : []) {
        tokens.add(token);
      }
    } catch {}

    for (const script of document.scripts) {
      const scriptText = script.textContent || "";
      if (!BADGE_KEY_REGEX.test(scriptText)) continue;
      BADGE_KEY_REGEX.lastIndex = 0;

      for (const match of scriptText.matchAll(BADGE_KEY_REGEX)) {
        const token = extractArtTokenNearMatch(scriptText, match.index);
        if (token) tokens.add(token);
      }
    }

    return tokens;
  };

  const extractVideoIdFromUrl = (url) => {
    const match = (url || "").match(TITLE_URL_REGEX);
    return match ? match[1] || match[2] || "" : "";
  };

  const isExtensionElement = (element) =>
    Boolean(element.closest("#nflx-modal, .nflx-loader-overlay"));

  const elementHasLeavingBadge = (containerElement) => {
    const badgeAttributes = ["aria-label", "data-uia", "title"];

    for (const element of containerElement.querySelectorAll("*")) {
      if (element.children.length === 0) {
        const text = (element.textContent || "").trim();
        if (text && text.length <= 40 && LEAVING_REGEX.test(text)) return true;
      }

      for (const attribute of badgeAttributes) {
        const value = element.getAttribute(attribute);
        if (value && value.length <= 60 && LEAVING_REGEX.test(value)) {
          return true;
        }
      }
    }

    return false;
  };

  const findMyListTab = () => {
    const candidates = [
      ...document.querySelectorAll(
        'button, [role="tab"], [role="button"], a, li',
      ),
    ];

    return candidates.find((element) => {
      if (isExtensionElement(element)) return false;
      if (element.closest('nav, header, [role="navigation"], [role="menubar"]')) {
        return false;
      }
      if (element.querySelector("img")) return false;
      return (element.textContent || "").trim() === "My List";
    });
  };

  const tabIsSelected = (tab) => {
    if (!tab) return true;
    const selectedAttribute =
      tab.getAttribute("aria-selected") ?? tab.getAttribute("aria-pressed");
    return selectedAttribute !== null ? selectedAttribute === "true" : true;
  };

  const findGrid = () => {
    if (!/my-list|my-netflix/i.test(location.pathname)) return null;

    return { tab: findMyListTab() || null, container: document.body };
  };

  // Climb from a link to the largest container holding only that single title
  const findCardRoot = (anchor, boundary) => {
    let currentNode = anchor;

    for (let depth = 0; depth < 6; depth++) {
      const parent = currentNode.parentElement;
      if (!parent || parent === boundary || parent === document.body) break;

      let titleLinkCount = 0;
      for (const link of parent.querySelectorAll("a[href]")) {
        if (TITLE_URL_REGEX.test(link.href) && ++titleLinkCount > 1) break;
      }
      if (titleLinkCount > 1) break;

      currentNode = parent;
    }

    return currentNode;
  };

  const extractVideoIdFromElement = (element) => {
    let currentNode = element;

    for (let depth = 0; depth < 4 && currentNode; depth++) {
      const fromHref = extractVideoIdFromUrl(
        currentNode.getAttribute?.("href") || "",
      );
      if (fromHref) return fromHref;

      for (const attribute of currentNode.attributes || []) {
        if (!/^data-/.test(attribute.name)) continue;

        const fromUrl = extractVideoIdFromUrl(attribute.value);
        if (fromUrl) return fromUrl;

        if (/video-?id|title-?id/i.test(attribute.name)) {
          const digits = attribute.value.match(/^\d+$/)?.[0];
          if (digits) return digits;
        }
      }

      currentNode = currentNode.parentElement;
    }

    return "";
  };

  const isAfterTab = (grid, element) =>
    !grid.tab ||
    Boolean(
      grid.tab.compareDocumentPosition(element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );

  const getCards = (grid, knownKeys = new Set()) => {
    const cards = [];
    const seenIds = new Set();

    for (const anchor of document.querySelectorAll("a[href]")) {
      if (isExtensionElement(anchor)) continue;

      // Skip rows above the tab bar such as Continue Watching
      if (!isAfterTab(grid, anchor)) continue;

      const videoId =
        extractVideoIdFromUrl(anchor.href) || extractVideoIdFromElement(anchor);
      if (!videoId || seenIds.has(videoId) || knownKeys.has(videoId)) continue;

      const cardRoot = findCardRoot(anchor, grid.container);
      const cardImage =
        cardRoot.querySelector("img") || anchor.querySelector("img");
      if (!cardImage && !anchor.textContent.trim()) continue;

      seenIds.add(videoId);
      cards.push({
        key: videoId,
        id: videoId,
        href: anchor.href,
        src: cardImage?.src || "",
        srcset: cardImage?.srcset || "",
        title:
          cardImage?.alt ||
          anchor.getAttribute("aria-label") ||
          anchor.textContent?.trim() ||
          "",
        hasLeavingBadge: elementHasLeavingBadge(cardRoot),
      });
    }

    return cards;
  };

  return {
    getLeavingSoonDetails,
    getBadgeArtTokens,
    findGrid,
    tabIsSelected,
    getCards,
  };
})();