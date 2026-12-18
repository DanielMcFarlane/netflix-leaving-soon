//
//  controller.js
//  netflix-leaving-soon
//
//  Created by Daniel McFarlane on 10/06/2025
//
//  Orchestrates the scrolling logic and connects the Model to the View.
//

(async function () {
  const ALLOW_DATA_ONLY_MATCHES = true;
  const DEBUG = false; // Toggle for console debugging

  const sleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));

  const normaliseTitle = (text) =>
    (text || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

  const mergeCards = (collectedCards, cards) => {
    let addedCount = 0;

    for (const card of cards) {
      const existingCard = collectedCards.get(card.key);

      if (!existingCard) {
        collectedCards.set(card.key, card);
        addedCount++;
        continue;
      }

      if (card.hasLeavingBadge && !existingCard.hasLeavingBadge) {
        existingCard.hasLeavingBadge = true;
      }
    }

    return addedCount;
  };

  const scanList = async () => {
    let grid = window.NFLX.Model.findGrid();
    if (!grid) return { cards: [], scanned: false };

    if (grid.tab && !window.NFLX.Model.tabIsSelected(grid.tab)) {
      try {
        grid.tab.click();
      } catch {}
      await sleep(1000);
      grid = window.NFLX.Model.findGrid() || grid;
    }

    const collectedCards = new Map();
    const startScrollY = window.scrollY;
    const emergencyStopLimit = 250;
    const idleLimit = 4;
    let idleScans = 0;
    let scanIteration = 0;

    window.scrollTo(0, 0);

    while (scanIteration < emergencyStopLimit && idleScans < idleLimit) {
      scanIteration++;

      grid = window.NFLX.Model.findGrid() || grid;
      const addedCount = mergeCards(
        collectedCards,
        window.NFLX.Model.getCards(grid, new Set(collectedCards.keys())),
      );

      // Scroll incrementally so lazy-loaded and virtualised rows are captured
      const scroller = document.scrollingElement || document.documentElement;
      const atBottom =
        Math.ceil(window.scrollY + window.innerHeight) >=
        scroller.scrollHeight - 4;

      idleScans = atBottom && addedCount === 0 ? idleScans + 1 : 0;

      atBottom
        ? window.scrollTo(0, scroller.scrollHeight)
        : window.scrollBy(0, Math.round(window.innerHeight * 0.8));

      await sleep(atBottom ? 600 : 300);
    }

    grid = window.NFLX.Model.findGrid() || grid;
    mergeCards(
      collectedCards,
      window.NFLX.Model.getCards(grid, new Set(collectedCards.keys())),
    );

    if (DEBUG) {
      console.info(
        `[Netflix Leaving Soon] cards=${collectedCards.size} iterations=${scanIteration}`,
      );
    }

    window.scrollTo(0, startScrollY);

    return {
      cards: [...collectedCards.values()],
      scanned: true,
    };
  };

  const deduplicateTitles = (titles) => {
    // Cards matched by badge alone can duplicate entries matched by ID
    const seenKeys = new Set();

    return titles.filter(({ id, title }) => {
      const dedupeKey = normaliseTitle(title || id);
      if (seenKeys.has(dedupeKey)) return false;
      seenKeys.add(dedupeKey);
      return true;
    });
  };

  const logDebugSummary = (
    scanResult,
    matchedCards,
    leavingSoonTitles,
    badgeArtTokenCount,
  ) => {
    console.info(
      `[Netflix Leaving Soon] ${leavingSoonTitles.length} leaving soon in My List ` +
        `(scanned ${scanResult.cards.length} titles; ${badgeArtTokenCount} badge images known)`,
    );

    if (matchedCards.length) {
      console.table(
        matchedCards.map(({ card, viaDom, viaData }) => ({
          title: card.title,
          id: card.id,
          badgeInDom: viaDom,
          inNetworkOrScriptData: viaData,
        })),
      );
    }

    if (leavingSoonTitles.length) {
      console.table(
        leavingSoonTitles.map(({ title, id }) => ({
          title,
          id,
          url: id ? `https://www.netflix.com/title/${id}` : "",
        })),
      );
    }
  };

  const initialise = async () => {
    let loadingOverlay;

    try {
      loadingOverlay = window.NFLX.View.showLoadingScreen();

      const scanResult = await scanList();
      const leavingSoonData = window.NFLX.Model.getLeavingSoonDetails();
      const leavingTitleKeys = new Set(
        [...leavingSoonData.values()]
          .map(({ title }) => normaliseTitle(title))
          .filter(Boolean),
      );

      const badgeArtTokens = [...window.NFLX.Model.getBadgeArtTokens()];
      const hasBadgeArt = (card) =>
        badgeArtTokens.some(
          (token) => card.src.includes(token) || card.srcset.includes(token),
        );

      const matchedCards = scanResult.cards
        .filter((card) => card.id || (card.hasLeavingBadge && card.title))
        .map((card) => ({
          card,
          viaDom: card.hasLeavingBadge || hasBadgeArt(card),
          viaData:
            leavingSoonData.has(card.id) ||
            (Boolean(card.title) &&
              leavingTitleKeys.has(normaliseTitle(card.title))),
        }))
        .filter(
          ({ viaDom, viaData }) =>
            viaDom || (ALLOW_DATA_ONLY_MATCHES && viaData),
        );

      let leavingSoonTitles = deduplicateTitles(
        matchedCards.map(({ card }) => ({
          id: card.id,
          title: card.title || leavingSoonData.get(card.id)?.title || "",
        })),
      );

      if (scanResult.cards.length === 0 && leavingSoonData.size > 0) {
        leavingSoonTitles = [...leavingSoonData.values()].map(
          ({ id, title }) => ({ id, title }),
        );
        scanResult.scanned = true;
      }

      leavingSoonTitles.sort((a, b) => a.title.localeCompare(b.title));

      if (DEBUG) {
        logDebugSummary(
          scanResult,
          matchedCards,
          leavingSoonTitles,
          badgeArtTokens.length,
        );
      }

      window.NFLX.View.buildAndShowModal({
        titles: leavingSoonTitles,
        scanned: scanResult.scanned,
      });
    } catch (error) {
      console.error("Netflix Leaving Soon Extension Error:", error);
    } finally {
      loadingOverlay?.remove();
    }
  };

  initialise();
})();
