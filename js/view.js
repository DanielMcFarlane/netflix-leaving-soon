//
//  view.js
//  netflix-leaving-soon
//
//  Created by Daniel McFarlane on 10/06/2025
//
//  Contains the user interface rendering logic.
//

window.NFLX = window.NFLX || {};

window.NFLX.View = (function () {
  const createElement = (tag, attributes = {}, children = []) => {
    const element = document.createElement(tag);

    for (const [key, value] of Object.entries(attributes)) {
      if (key.startsWith("on") && typeof value === "function") {
        element.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "style") {
        element.style.cssText = value;
      } else {
        element[key] = value;
      }
    }

    element.append(...children);
    return element;
  };

  const showLoadingScreen = () => {
    const loadingOverlay = createElement(
      "div",
      { className: "nflx-loader-overlay" },
      [
        createElement("div", { className: "nflx-spinner" }),
        createElement("div", {
          className: "nflx-loader-text",
          textContent: "Loading all titles...",
        }),
      ],
    );

    document.body.appendChild(loadingOverlay);
    return loadingOverlay;
  };

  const getModalHeaderText = (hasTitles, scanned) => {
    if (hasTitles) return "Leaving Soon";
    return scanned ? "No Titles Found" : "Something Went Wrong";
  };

  const createModalHeader = (headerText) =>
    createElement("div", { className: "nflx-modal-header" }, [
      createElement("h3", {
        id: "nflx-modal-title",
        className: "nflx-modal-title",
        textContent: headerText,
      }),
    ]);

  const createModalBody = (titles, scanned) => {
    if (!scanned || titles.length === 0) {
      return createElement("div", {
        className: "nflx-modal-body-empty",
        textContent: scanned
          ? "No titles in your list are leaving soon."
          : "We could not scan the page. The layout may have changed or the page hasn't fully loaded.",
      });
    }

    return createElement(
      "ul",
      { className: "nflx-list" },
      titles.map(({ title, id }) =>
        createElement("li", { className: "nflx-list-item" }, [
          createElement("a", {
            href: id
              ? `https://www.netflix.com/title/${id}`
              : `https://www.netflix.com/search?q=${encodeURIComponent(title)}`,
            textContent: title,
            className: "nflx-list-link",
            target: "_blank",
            rel: "noopener noreferrer",
          }),
        ]),
      ),
    );
  };

  const createModalFooter = () =>
    createElement("div", { className: "nflx-modal-footer" }, [
      createElement(
        "form",
        { method: "dialog", className: "nflx-modal-form" },
        [
          createElement("button", {
            id: "nflx-modal-btn",
            textContent: "Close",
          }),
        ],
      ),
    ]);

  const buildAndShowModal = ({ titles, scanned }) => {
    document.getElementById("nflx-modal")?.remove();

    const headerText = getModalHeaderText(titles.length > 0, scanned);
    const modalDialog = createElement(
      "dialog",
      {
        id: "nflx-modal",
        "aria-labelledby": "nflx-modal-title",
        onclose: (event) => event.target.remove(),
      },
      [
        createModalHeader(headerText),
        createModalBody(titles, scanned),
        createModalFooter(),
      ],
    );

    document.body.appendChild(modalDialog);
    modalDialog.showModal();
  };

  return {
    showLoadingScreen,
    buildAndShowModal,
  };
})();