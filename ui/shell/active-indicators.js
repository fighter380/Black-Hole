"use strict";

(() => {
  function makeIndicator(className) {
    const indicator = document.createElement("span");
    indicator.className = "lab-active-indicator " + className;
    indicator.setAttribute("aria-hidden", "true");
    return indicator;
  }

  function positionIndicator(indicator, transform) {
    if (!transform) {
      indicator.classList.remove("is-visible");
      return;
    }

    if (!indicator.classList.contains("is-visible")) {
      // Settle at the first active item without crossing the empty track.
      indicator.style.transition = "none";
      indicator.style.transform = transform;
      indicator.classList.add("is-visible");
      indicator.getBoundingClientRect();
      indicator.style.transition = "";
      return;
    }

    indicator.style.transform = transform;
  }

  const rail = document.querySelector(".lab-rail");
  if (rail) {
    const indicator = makeIndicator("lab-active-indicator-rail");
    rail.append(indicator);
    let selectedByUser;

    function syncRail() {
      const active = selectedByUser?.getAttribute("aria-pressed") === "true"
        ? selectedByUser
        : rail.querySelector('#view-git[aria-pressed="true"]')
          ?? rail.querySelector('.lab-rail-button[aria-pressed="true"]');
      if (!active || !rail.clientHeight) {
        positionIndicator(indicator);
        return;
      }

      const railBounds = rail.getBoundingClientRect();
      const targetBounds = active.getBoundingClientRect();
      const center = targetBounds.top + targetBounds.height / 2 - railBounds.top;
      positionIndicator(indicator, `translateY(${center - 10}px)`);
    }

    rail.addEventListener("click", event => {
      const toggle = event.target.closest(".lab-rail-button[aria-pressed]");
      if (toggle) selectedByUser = toggle;
      syncRail();
    });
    new MutationObserver(syncRail).observe(rail, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-pressed"],
    });
    new ResizeObserver(syncRail).observe(rail);
    syncRail();
  }

  const tabs = document.getElementById("open-editor-tabs");
  if (tabs) {
    // The tab renderer replaces the nav's children. Keep its indicator on a
    // separate, clipped track so an in-progress transition can retarget.
    const strip = document.createElement("div");
    strip.className = "lab-tab-strip";
    tabs.before(strip);
    strip.append(tabs);

    const track = document.createElement("div");
    track.className = "lab-tab-indicator-track";
    track.setAttribute("aria-hidden", "true");
    const indicator = makeIndicator("lab-active-indicator-tab");
    track.append(indicator);
    strip.append(track);
    let observedTab;

    function syncScroll() {
      track.style.transform = `translateX(${-tabs.scrollLeft}px)`;
    }

    function syncTabs() {
      const active = tabs.querySelector('.lab-open-tab-select[aria-current="true"]')?.closest(".lab-open-tab");
      if (observedTab !== active) {
        if (observedTab) resize.unobserve(observedTab);
        if (active) resize.observe(active);
        observedTab = active;
      }
      if (!active || !tabs.clientWidth) {
        positionIndicator(indicator);
        return;
      }

      const bounds = tabs.getBoundingClientRect();
      const target = active.getBoundingClientRect();
      const x = target.left - bounds.left + tabs.scrollLeft + 6;
      const y = tabs.clientHeight - 2;
      const width = Math.max(1, target.width - 12);
      syncScroll();
      positionIndicator(indicator, `translate(${x}px, ${y}px) scaleX(${width})`);
    }

    const resize = new ResizeObserver(syncTabs);
    resize.observe(tabs);
    tabs.addEventListener("scroll", syncScroll, { passive: true });
    new MutationObserver(syncTabs).observe(tabs, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-current", "hidden"],
    });
    syncTabs();
  }
})();
