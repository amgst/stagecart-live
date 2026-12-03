/* Stagecart shoppable video feed: a row of video cards that opens a
   full-screen, swipeable player with Buy buttons on each video. */
(function () {
  "use strict";

  var SID_KEY = "stagecart_sid";

  function sessionId() {
    try {
      var sid = localStorage.getItem(SID_KEY);
      if (!sid) {
        sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
        localStorage.setItem(SID_KEY, sid);
      }
      return sid;
    } catch (e) {
      return "anon-" + Math.random().toString(36).slice(2);
    }
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined || value === false) return;
        if (key === "text") node.textContent = value;
        else if (key === "html") node.innerHTML = value; // static icon markup only
        else if (key === "class") node.className = value;
        else if (key.slice(0, 2) === "on") node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value === true ? "" : value);
      });
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function money(cents) {
    var shopify = window.Shopify;
    var currency = (shopify && shopify.currency && shopify.currency.active) || "USD";
    try {
      return new Intl.NumberFormat(document.documentElement.lang || undefined, {
        style: "currency",
        currency: currency,
      }).format(cents / 100);
    } catch (e) {
      return (cents / 100).toFixed(2) + " " + currency;
    }
  }

  function sized(url, width) {
    if (!url) return null;
    if (url.indexOf("//") === 0) url = "https:" + url;
    return url + (url.indexOf("?") > -1 ? "&" : "?") + "width=" + width;
  }

  function isHls(url) {
    try {
      return /\.m3u8$/i.test(new URL(url, location.href).pathname);
    } catch (e) {
      return /\.m3u8/i.test(url);
    }
  }

  var hlsPromise = null;
  function loadHls(src) {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (!hlsPromise) {
      hlsPromise = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.onload = function () { resolve(window.Hls); };
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    return hlsPromise;
  }

  var ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
    cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 10.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.76L20 8H6.2" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9" cy="19" r="1.4" fill="currentColor"/><circle cx="17" cy="19" r="1.4" fill="currentColor"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M17 9l4 6M21 9l-4 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
  };

  /** Product JSON from the storefront, fetched once per handle. */
  var productCache = {};
  function fetchProduct(shopRoot, handle) {
    if (!productCache[handle]) {
      productCache[handle] = fetch(shopRoot + "products/" + encodeURIComponent(handle) + ".js")
        .then(function (res) { return res.ok ? res.json() : null; })
        .catch(function () { return null; });
    }
    return productCache[handle];
  }

  function Feed(root) {
    this.root = root;
    this.mount = root.querySelector(".scf__mount");
    this.proxy = root.dataset.proxy;
    this.shopRoot = root.dataset.root || "/";
    this.cartUrl = root.dataset.cartUrl || "/cart";
    this.product = root.dataset.product || "";
    this.limit = root.dataset.limit || "12";
    this.playlist = (root.dataset.playlist || "").trim();
    this.previews = root.dataset.previews === "true";
    this.designMode = root.dataset.designMode === "true";
    this.sid = sessionId();
    this.muted = false;
    this.viewed = {};
    try {
      this.t = JSON.parse(root.querySelector("[data-stagecart-i18n]").textContent);
    } catch (e) {
      this.t = {};
    }
    this.load();
  }

  Feed.prototype.track = function (video, type, productId) {
    fetch(this.proxy + "/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ showId: video.id, sid: this.sid, type: type, productId: productId || null }),
      keepalive: true,
    }).catch(function () {});
  };

  Feed.prototype.load = function () {
    var self = this;
    var q = "?limit=" + encodeURIComponent(this.limit) +
      (this.product ? "&product=" + encodeURIComponent(this.product) : "") +
      (this.playlist ? "&playlist=" + encodeURIComponent(this.playlist) : "");
    fetch(this.proxy + "/feed" + q, { credentials: "same-origin" })
      .then(function (res) { return res.ok ? res.json() : { videos: [] }; })
      .then(function (data) {
        self.videos = (data.videos || []).filter(function (v) { return v.playbackUrl; });
        if (!self.videos.length) return self.renderEmpty();
        var layout = self.root.dataset.layout;
        if (layout === "slider") self.renderSlider();
        else if (layout === "strip") self.renderStrip();
        else self.renderCarousel();
      })
      .catch(function (err) {
        console.warn("[Stagecart]", err);
        self.renderEmpty();
      });
  };

  Feed.prototype.renderEmpty = function () {
    this.mount.innerHTML = "";
    if (this.designMode) {
      this.mount.appendChild(el("div", { class: "scf__empty", text: this.t.noVideos }));
    } else {
      this.root.hidden = true;
    }
  };

  /* ---------- Carousel of video cards ---------- */

  Feed.prototype.renderCarousel = function () {
    var self = this;
    var t = this.t;
    this.mount.innerHTML = "";
    var track = el("div", { class: "scf__track", role: "list" });

    this.cards = this.videos.map(function (video, i) {
      var card = self.buildCard(video, i, "scf__card");
      track.appendChild(card);
      return card;
    });

    var scrollBy = function (dir) {
      track.scrollBy({ left: dir * track.clientWidth * 0.8, behavior: "smooth" });
    };
    var prev = el("button", { type: "button", class: "scf__arrow scf__arrow--prev", "aria-label": t.previous, html: ICON.left, onclick: function () { scrollBy(-1); } });
    var next = el("button", { type: "button", class: "scf__arrow scf__arrow--next", "aria-label": t.next, html: ICON.right, onclick: function () { scrollBy(1); } });
    var updateArrows = function () {
      prev.hidden = track.scrollLeft < 8;
      next.hidden = track.scrollLeft + track.clientWidth >= track.scrollWidth - 8;
    };
    track.addEventListener("scroll", updateArrows, { passive: true });
    window.addEventListener("resize", updateArrows);

    this.mount.appendChild(el("div", { class: "scf__carousel" }, [track, prev, next]));
    updateArrows();
    if (this.previews) this.startPreviews();
  };

  /** A tappable video card: poster or silent preview, title and product chip. */
  Feed.prototype.buildCard = function (video, i, className) {
    var self = this;
    var t = this.t;
    var first = video.products[0];
    var poster = video.posterUrl
      ? el("img", { class: "scf__poster", src: video.posterUrl, alt: "", loading: "lazy" })
      : null;
    var showInfo = this.root.dataset.info !== "false";
    var card = el(
      "button",
      {
        type: "button",
        class: className,
        role: "listitem",
        "data-video": String(i),
        "aria-label": video.title,
        onclick: function () { self.open(i, card); },
      },
      [
        poster,
        el("span", { class: "scf__play", html: ICON.play }),
        showInfo
          ? el("span", { class: "scf__card-info" }, [
              el("span", { class: "scf__card-title", text: video.title }),
              first
                ? el("span", { class: "scf__chip" }, [
                    first.imageUrl ? el("img", { src: sized(first.imageUrl, 80), alt: "", loading: "lazy" }) : null,
                    el("span", {
                      text: video.products.length > 1 ? video.products.length + " " + t.products : first.title,
                    }),
                  ])
                : null,
            ])
          : null,
      ],
    );
    return card;
  };

  /* ---------- Full-width slider ---------- */

  Feed.prototype.renderSlider = function () {
    var self = this;
    var t = this.t;
    var data = this.root.dataset;
    this.mount.innerHTML = "";

    var track = el("div", { class: "scs__track", role: "list" });
    this.cards = this.videos.map(function (video, i) {
      var card = self.buildCard(video, i, "scf__card scs__slide");
      track.appendChild(card);
      return card;
    });

    var gap = function () { return parseFloat(getComputedStyle(track).columnGap) || 0; };
    var step = function () { return self.cards[0].offsetWidth + gap(); };
    var perView = function () { return Math.max(1, Math.round((track.clientWidth + gap()) / step())); };
    var pages = function () { return Math.max(1, self.cards.length - perView() + 1); };
    var current = function () { return Math.min(pages() - 1, Math.round(track.scrollLeft / step())); };
    var goTo = function (i) {
      var last = pages() - 1;
      if (i > last) i = 0;
      if (i < 0) i = last;
      track.scrollTo({ left: i * step(), behavior: "smooth" });
    };

    var prev = el("button", { type: "button", class: "scf__arrow scf__arrow--prev", "aria-label": t.previous, html: ICON.left, onclick: function () { goTo(current() - 1); } });
    var next = el("button", { type: "button", class: "scf__arrow scf__arrow--next", "aria-label": t.next, html: ICON.right, onclick: function () { goTo(current() + 1); } });
    var showArrows = data.arrows !== "false";
    var showDots = data.dots !== "false";
    var dots = el("div", { class: "scs__dots" });
    var wrapEl = null;

    var renderDots = function () {
      var count = pages();
      if (dots.childNodes.length !== count) {
        dots.innerHTML = "";
        for (var i = 0; i < count; i++) {
          (function (n) {
            dots.appendChild(el("button", { type: "button", class: "scs__dot", "aria-label": t.goToSlide + " " + (n + 1), onclick: function () { goTo(n); } }));
          })(i);
        }
      }
      var active = current();
      Array.prototype.forEach.call(dots.childNodes, function (dot, i) {
        if (i === active) dot.setAttribute("aria-current", "true");
        else dot.removeAttribute("aria-current");
      });
      var single = count <= 1;
      if (wrapEl) {
        wrapEl.classList.toggle("scs--fits", single);
        // One slide across a wide screen: show it as an uncropped video banner.
        wrapEl.classList.toggle("scs--banner", perView() === 1 && track.clientWidth >= 750);
      }
      dots.hidden = !showDots || single;
      prev.hidden = !showArrows || single;
      next.hidden = !showArrows || single;
    };

    var dotsTimer = null;
    track.addEventListener("scroll", function () {
      if (dotsTimer) return;
      dotsTimer = setTimeout(function () {
        dotsTimer = null;
        renderDots();
      }, 60);
    }, { passive: true });
    window.addEventListener("resize", renderDots);

    wrapEl = el("div", { class: "scs", role: "region", "aria-roledescription": "carousel", "aria-label": data.heading || t.videos }, [track, prev, next]);
    this.mount.appendChild(wrapEl);
    this.mount.appendChild(dots);
    renderDots();

    // Auto-slide: pauses on hover, focus, touch, when off screen or in the player.
    var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (data.autoplay === "true" && !reduced && this.cards.length > 1) {
      var speed = Math.max(2, Number(data.speed) || 5) * 1000;
      var hovering = false;
      var focused = false;
      var touchedAt = 0;
      var visible = true;
      var wrap = this.mount.firstChild;
      wrap.addEventListener("mouseenter", function () { hovering = true; });
      wrap.addEventListener("mouseleave", function () { hovering = false; });
      wrap.addEventListener("focusin", function () { focused = true; });
      wrap.addEventListener("focusout", function () { focused = false; });
      track.addEventListener("pointerdown", function () { touchedAt = Date.now(); }, { passive: true });
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; }, { threshold: 0.3 }).observe(track);
      }
      this.slideTimer = setInterval(function () {
        if (hovering || focused || !visible || self.isOpen || document.hidden) return;
        if (Date.now() - touchedAt < 6000) return;
        goTo(current() + 1);
      }, speed);
    }

    if (this.previews) this.startPreviews();
  };

  /* ---------- Edge-to-edge video strip ---------- */

  Feed.prototype.renderStrip = function () {
    var self = this;
    var t = this.t;
    var data = this.root.dataset;
    var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var moving = data.autoscroll !== "false" && !reduced;
    var speed = Math.max(5, Number(data.speed) || 30); // pixels per second

    var build = function () {
      self.mount.innerHTML = "";
      var track = el("div", { class: "sst__track", role: "list" });
      var wrap = el("div", { class: "sst" + (moving ? "" : " sst--static"), "aria-label": data.heading || t.videos, role: "region" }, [track]);
      self.mount.appendChild(wrap);

      var addSet = function (copy) {
        return self.videos.map(function (video, i) {
          var card = self.buildCard(video, i, "scf__card sst__card");
          if (copy) {
            // Repeats exist only for the endless loop: keep them out of the tab order.
            card.setAttribute("aria-hidden", "true");
            card.tabIndex = -1;
          }
          track.appendChild(card);
          return card;
        });
      };

      self.cards = addSet(false);
      if (moving) {
        var first = self.cards[0];
        var gap = parseFloat(getComputedStyle(track).columnGap) || 0;
        var setWidth = self.cards.length * (first.offsetWidth + gap);
        // Enough copies to cover the screen while one set scrolls out of view.
        var copies = Math.max(1, Math.ceil(wrap.clientWidth / setWidth));
        for (var c = 0; c < copies; c++) self.cards = self.cards.concat(addSet(true));
        track.style.setProperty("--sst-shift", setWidth + "px");
        track.style.setProperty("--sst-duration", setWidth / speed + "s");
      }
      if (self.previewObserver) self.previewObserver.disconnect();
      if (self.previews) self.startPreviews();
    };

    build();
    if (moving) {
      // Card sizes change with the screen: rebuild the loop after resizing.
      var lastWidth = window.innerWidth;
      var timer = null;
      window.addEventListener("resize", function () {
        if (Math.abs(window.innerWidth - lastWidth) < 40) return;
        clearTimeout(timer);
        timer = setTimeout(function () {
          lastWidth = window.innerWidth;
          if (!self.isOpen) build();
        }, 250);
      });
    }
  };

  /** Silent looping previews for cards in view (MP4 only; HLS needs a library). */
  Feed.prototype.startPreviews = function () {
    if (!("IntersectionObserver" in window)) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var self = this;
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var video = self.videos[Number(entry.target.dataset.video)];
          var preview = entry.target.querySelector(".scf__preview");
          if (entry.isIntersecting) {
            if (!preview) {
              preview = el("video", { class: "scf__preview", muted: true, loop: true, playsinline: true, preload: "metadata", "aria-hidden": "true" });
              preview.muted = true;
              preview.src = video.playbackUrl;
              entry.target.insertBefore(preview, entry.target.firstChild);
            }
            var p = preview.play();
            if (p && p.catch) p.catch(function () {});
          } else if (preview) {
            preview.pause();
          }
        });
      },
      // The strip shows cards cut off at the edges, so play them sooner.
      { threshold: this.root.dataset.layout === "strip" ? 0.2 : 0.6 },
    );
    this.cards.forEach(function (card) {
      if (isHls(self.videos[Number(card.dataset.video)].playbackUrl)) return;
      io.observe(card);
    });
    this.previewObserver = io;
  };

  /* ---------- Full-screen player ---------- */

  Feed.prototype.buildModal = function () {
    var self = this;
    var t = this.t;
    var styles = getComputedStyle(this.root);

    this.feed = el("div", { class: "scf-modal__feed" });
    this.slides = this.videos.map(function (video, i) { return self.buildSlide(video, i); });
    this.slides.forEach(function (s) { self.feed.appendChild(s.node); });

    this.cartCount = el("span", { class: "scf-modal__count", hidden: true });
    this.toast = el("div", { class: "scf-modal__toast", role: "status", hidden: true });
    this.sheet = el("div", { class: "scf-sheet", hidden: true });
    this.upBtn = el("button", { type: "button", class: "scf-modal__nav-btn", "aria-label": t.previous, html: ICON.up, onclick: function () { self.go(self.index - 1); } });
    this.downBtn = el("button", { type: "button", class: "scf-modal__nav-btn", "aria-label": t.next, html: ICON.down, onclick: function () { self.go(self.index + 1); } });
    this.closeBtn = el("button", { type: "button", class: "scf-modal__icon-btn", "aria-label": t.close, html: ICON.close, onclick: function () { self.close(); } });

    this.modal = el(
      "div",
      {
        class: "scf-modal",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": this.root.dataset.heading || t.videos,
        hidden: true,
        style:
          "--scf-accent:" + styles.getPropertyValue("--scf-accent") +
          ";--scf-radius:" + styles.getPropertyValue("--scf-radius"),
      },
      [
        this.feed,
        el("div", { class: "scf-modal__actions" }, [
          this.closeBtn,
          el("a", { class: "scf-modal__icon-btn", href: this.cartUrl, "aria-label": t.cart, html: ICON.cart }, [this.cartCount]),
        ]),
        el("div", { class: "scf-modal__nav" }, [this.upBtn, this.downBtn]),
        this.sheet,
        this.toast,
      ],
    );

    this.modal.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if (!self.sheet.hidden) self.closeSheet();
        else self.close();
      } else if (e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        self.go(self.index + 1);
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        self.go(self.index - 1);
      } else if (e.key === "Tab") {
        self.trapFocus(e);
      }
    });

    if ("IntersectionObserver" in window) {
      this.slideObserver = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting && self.isOpen) self.activate(Number(entry.target.dataset.index));
          });
        },
        { root: this.feed, threshold: 0.6 },
      );
      this.slides.forEach(function (s) { self.slideObserver.observe(s.node); });
    }

    document.body.appendChild(this.modal);
  };

  Feed.prototype.buildSlide = function (video, i) {
    var self = this;
    var t = this.t;
    var media = el("video", { class: "scf-slide__video", playsinline: true, "webkit-playsinline": true, loop: true, preload: "none" });
    if (video.posterUrl) media.poster = video.posterUrl;
    var progress = el("span", { class: "scf-slide__progress-bar" });
    var muteBtn = el("button", { type: "button", class: "scf-slide__mute", "aria-label": t.mute, html: ICON.sound });
    var playHint = el("span", { class: "scf-slide__paused", html: ICON.play, hidden: true });
    var products = el("div", { class: "scf-slide__products", role: "list" });
    var productsWrap = el("div", { class: "scf-slide__shop" }, [products]);

    var productsNext = el("button", {
      type: "button",
      class: "scf-slide__products-next",
      "aria-label": t.next,
      html: ICON.right,
      hidden: true,
      onclick: function () { products.scrollBy({ left: products.clientWidth * 0.8, behavior: "smooth" }); },
    });
    productsWrap.appendChild(productsNext);

    media.addEventListener("click", function () {
      if (media.paused) self.playCurrent();
      else media.pause();
    });
    media.addEventListener("play", function () { playHint.hidden = true; });
    media.addEventListener("pause", function () { if (self.index === i && self.isOpen) playHint.hidden = false; });
    media.addEventListener("timeupdate", function () {
      if (media.duration) progress.style.width = (media.currentTime / media.duration) * 100 + "%";
      if (slide.cardList) self.updateTimed(slide);
    });
    muteBtn.addEventListener("click", function () {
      self.setMuted(!self.muted);
    });

    var node = el("section", { class: "scf-slide", "data-index": String(i), "aria-label": video.title }, [
      el("div", { class: "scf-slide__frame" }, [
        media,
        el("div", { class: "scf-slide__top" }, [
          el("span", { class: "scf-slide__progress" }, [progress]),
          el("div", { class: "scf-slide__heading" }, [
            el("span", { class: "scf-slide__title", text: video.title }),
            muteBtn,
          ]),
        ]),
        playHint,
        video.products.length ? productsWrap : null,
      ]),
    ]);

    var slide = { node: node, media: media, muteBtn: muteBtn, products: products, productsNext: productsNext, shop: productsWrap, video: video, loaded: false, attached: false };
    return slide;
  };

  Feed.prototype.open = function (index, opener) {
    if (!this.modal) this.buildModal();
    this.opener = opener || null;
    this.isOpen = true;
    this.prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    this.modal.hidden = false;
    this.root.classList.add("scf--playing");
    // Pause card previews while the player is open.
    if (this.cards) {
      this.cards.forEach(function (card) {
        var p = card.querySelector(".scf__preview");
        if (p) p.pause();
      });
    }
    this.feed.scrollTop = this.slides[index].node.offsetTop;
    this.activate(index, true);
    this.refreshCartCount();
    this.closeBtn.focus({ preventScroll: true });
  };

  Feed.prototype.close = function () {
    this.isOpen = false;
    this.closeSheet();
    this.slides.forEach(function (s) { s.media.pause(); });
    this.modal.hidden = true;
    this.root.classList.remove("scf--playing");
    document.documentElement.style.overflow = this.prevOverflow || "";
    if (this.opener) this.opener.focus({ preventScroll: true });
    if (this.cards && this.previewObserver) {
      // Resume previews that are still on screen.
      this.cards.forEach(function (card) {
        var p = card.querySelector(".scf__preview");
        if (p) {
          var r = card.getBoundingClientRect();
          if (r.bottom > 0 && r.top < window.innerHeight) {
            var pr = p.play();
            if (pr && pr.catch) pr.catch(function () {});
          }
        }
      });
    }
  };

  Feed.prototype.go = function (index) {
    if (index < 0 || index >= this.slides.length) return;
    this.slides[index].node.scrollIntoView({ behavior: "smooth", block: "start" });
    if (!this.slideObserver) this.activate(index);
  };

  Feed.prototype.attach = function (slide) {
    if (slide.attached) return;
    slide.attached = true;
    var url = slide.video.playbackUrl;
    var media = slide.media;
    if (!isHls(url) || media.canPlayType("application/vnd.apple.mpegurl")) {
      media.preload = "auto";
      media.src = url;
      return;
    }
    loadHls(this.root.dataset.hlsSrc)
      .then(function (Hls) {
        if (!Hls || !Hls.isSupported()) {
          media.src = url;
          return;
        }
        var hls = new Hls();
        slide.hls = hls;
        hls.loadSource(url);
        hls.attachMedia(media);
      })
      .catch(function (err) {
        console.warn("[Stagecart] Could not load the video library", err);
      });
  };

  Feed.prototype.activate = function (index, force) {
    if (!force && index === this.index) return;
    var self = this;
    this.index = index;
    this.closeSheet();
    this.slides.forEach(function (s, i) {
      if (i !== index) s.media.pause();
    });
    var slide = this.slides[index];
    this.attach(slide);
    // Warm up the next video so swiping feels instant.
    if (this.slides[index + 1]) this.attach(this.slides[index + 1]);
    this.loadProducts(slide);
    this.upBtn.disabled = index === 0;
    this.downBtn.disabled = index === this.slides.length - 1;
    this.playCurrent();
    if (!this.viewed[slide.video.id]) {
      this.viewed[slide.video.id] = true;
      self.track(slide.video, "view");
    }
  };

  Feed.prototype.playCurrent = function () {
    var self = this;
    var slide = this.slides[this.index];
    if (!slide) return;
    var media = slide.media;
    media.muted = this.muted;
    this.syncMuteButtons();
    var p = media.play();
    if (p && p.catch) {
      p.catch(function () {
        // Browsers can block sound without a fresh tap: fall back to muted.
        if (!media.muted) {
          self.setMuted(true);
          var retry = media.play();
          if (retry && retry.catch) retry.catch(function () {});
        }
      });
    }
  };

  Feed.prototype.setMuted = function (muted) {
    this.muted = muted;
    var slide = this.slides[this.index];
    if (slide) slide.media.muted = muted;
    this.syncMuteButtons();
  };

  Feed.prototype.syncMuteButtons = function () {
    var t = this.t;
    var muted = this.muted;
    this.slides.forEach(function (s) {
      s.muteBtn.innerHTML = muted ? ICON.muted : ICON.sound;
      s.muteBtn.setAttribute("aria-label", muted ? t.unmute : t.mute);
    });
  };

  /* ---------- Products on each video ---------- */

  Feed.prototype.loadProducts = function (slide) {
    if (slide.loaded) return;
    slide.loaded = true;
    var self = this;
    slide.cardList = [];
    slide.video.products.forEach(function (meta) {
      var card = el("div", { class: "scf-product", role: "listitem" });
      slide.products.appendChild(card);
      slide.cardList.push({ card: card, meta: meta });
      self.renderProduct(slide, card, meta, null);
      fetchProduct(self.shopRoot, meta.handle).then(function (data) {
        self.renderProduct(slide, card, meta, data);
      });
    });
    var checkOverflow = function () {
      var p = slide.products;
      slide.productsNext.hidden = p.scrollLeft + p.clientWidth >= p.scrollWidth - 8;
    };
    slide.products.addEventListener("scroll", checkOverflow, { passive: true });
    slide.checkOverflow = checkOverflow;
    this.updateTimed(slide);
    setTimeout(checkOverflow, 50);
  };

  /**
   * Products with an "appears at" time pop up when the video reaches it, and
   * hide again when it loops back. Products without one show the whole time.
   */
  Feed.prototype.updateTimed = function (slide) {
    var now = slide.media.currentTime || 0;
    var visible = 0;
    var revealed = null;
    slide.cardList.forEach(function (c) {
      var at = c.meta.showAt;
      var show = at === null || at === undefined || now >= at;
      if (show) visible++;
      if (show && c.card.hidden) {
        c.card.hidden = false;
        c.card.classList.remove("scf-product--pop");
        void c.card.offsetWidth; // restart the animation
        c.card.classList.add("scf-product--pop");
        revealed = c.card;
      } else if (!show && !c.card.hidden) {
        c.card.hidden = true;
      }
    });
    slide.shop.hidden = visible === 0;
    if (revealed) {
      slide.products.scrollTo({ left: Math.max(0, revealed.offsetLeft - 12), behavior: "smooth" });
      if (slide.checkOverflow) setTimeout(slide.checkOverflow, 400);
    }
  };

  Feed.prototype.priceNodes = function (meta, data) {
    var t = this.t;
    if (!data) return [el("span", { class: "scf-product__price", text: meta.price || "" })];
    var nodes = [];
    var from = data.price_varies ? t.from + " " : "";
    nodes.push(el("span", { class: "scf-product__price", text: from + money(data.price_min) }));
    if (data.compare_at_price_min && data.compare_at_price_min > data.price_min) {
      nodes.push(el("s", { class: "scf-product__compare", text: money(data.compare_at_price_min) }));
    }
    return nodes;
  };

  Feed.prototype.renderProduct = function (slide, card, meta, data) {
    var self = this;
    var t = this.t;
    var image = sized((data && data.featured_image) || meta.imageUrl, 160);
    var url = this.shopRoot + "products/" + meta.handle;
    var available = data ? data.variants.filter(function (v) { return v.available; }) : [];
    var soldOut = data && available.length === 0;
    var onLink = function () { self.track(slide.video, "product_click", meta.id); };

    card.innerHTML = "";
    card.appendChild(
      el("a", { class: "scf-product__image", href: url, onclick: onLink, tabindex: "-1", "aria-hidden": "true" }, [
        image ? el("img", { src: image, alt: "", loading: "lazy", width: "48", height: "48" }) : null,
      ]),
    );
    card.appendChild(
      el("div", { class: "scf-product__body" }, [
        el("a", { class: "scf-product__title", href: url, onclick: onLink, text: (data && data.title) || meta.title }),
        el("span", { class: "scf-product__prices" }, this.priceNodes(meta, data)),
      ]),
    );
    var buy = el("button", {
      type: "button",
      class: "scf-product__buy",
      disabled: !data || soldOut,
      text: soldOut ? t.soldOut : slide.video.buttonText || t.buy,
    });
    buy.addEventListener("click", function () {
      if (available.length === 1 && data.variants.length === 1) {
        self.addToCart(slide.video, meta, available[0].id, buy);
      } else {
        self.openSheet(slide.video, meta, data, buy);
      }
    });
    card.appendChild(buy);
  };

  /** Variant picker shown over the video when a product has options. */
  Feed.prototype.openSheet = function (video, meta, data, returnFocus) {
    var self = this;
    var t = this.t;
    var sheet = this.sheet;
    var select = el(
      "select",
      { class: "scf-sheet__select", "aria-label": t.chooseOption },
      data.variants.map(function (v) {
        return el("option", { value: String(v.id), disabled: !v.available, text: v.title + " — " + (v.available ? money(v.price) : t.soldOut) });
      }),
    );
    var firstAvailable = data.variants.filter(function (v) { return v.available; })[0];
    if (firstAvailable) select.value = String(firstAvailable.id);
    var add = el("button", { type: "button", class: "scf-sheet__add", text: t.addToCart });
    add.addEventListener("click", function () {
      self.addToCart(video, meta, select.value, add, function () { self.closeSheet(); });
    });
    var image = sized(data.featured_image || meta.imageUrl, 160);

    sheet.innerHTML = "";
    sheet.appendChild(
      el("div", { class: "scf-sheet__panel", role: "dialog", "aria-label": data.title }, [
        el("div", { class: "scf-sheet__head" }, [
          image ? el("img", { src: image, alt: "", width: "56", height: "56" }) : null,
          el("div", { class: "scf-sheet__info" }, [
            el("strong", { text: data.title }),
            el("span", { class: "scf-product__prices" }, this.priceNodes(meta, data)),
          ]),
          el("button", { type: "button", class: "scf-sheet__close", "aria-label": t.close, html: ICON.close, onclick: function () { self.closeSheet(); } }),
        ]),
        el("label", { class: "scf-sheet__label", text: t.chooseOption }),
        select,
        add,
      ]),
    );
    sheet.hidden = false;
    this.sheetReturn = returnFocus;
    select.focus();
  };

  Feed.prototype.closeSheet = function () {
    if (!this.sheet || this.sheet.hidden) return;
    this.sheet.hidden = true;
    this.sheet.innerHTML = "";
    if (this.sheetReturn) this.sheetReturn.focus({ preventScroll: true });
    this.sheetReturn = null;
  };

  Feed.prototype.addToCart = function (video, meta, variantId, button, done) {
    var self = this;
    var t = this.t;
    var label = button.textContent;
    button.disabled = true;
    button.textContent = t.adding;
    fetch(this.shopRoot + "cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ items: [{ id: Number(variantId), quantity: 1 }] }),
    })
      .then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error(body.description || body.message || t.addError);
          return body;
        });
      })
      .then(function () {
        self.track(video, "add_to_cart", meta.id);
        self.notify(t.added, true);
        self.refreshCartCount();
        self.refreshThemeCart();
        if (done) done();
      })
      .catch(function (err) {
        self.notify(err.message || t.addError);
      })
      .finally(function () {
        button.disabled = false;
        button.textContent = label;
      });
  };

  Feed.prototype.refreshCartCount = function () {
    var badge = this.cartCount;
    fetch(this.shopRoot + "cart.js")
      .then(function (res) { return res.json(); })
      .then(function (cart) {
        badge.textContent = cart.item_count;
        badge.hidden = !cart.item_count;
      })
      .catch(function () {});
  };

  /** Best effort: update the theme's own cart icon without a page reload. */
  Feed.prototype.refreshThemeCart = function () {
    var root = this.shopRoot;
    document.dispatchEvent(new CustomEvent("stagecart:cart-updated", { bubbles: true }));
    document.dispatchEvent(new CustomEvent("cart:refresh", { bubbles: true }));
    var bubble = document.getElementById("cart-icon-bubble");
    if (bubble) {
      fetch(root + "?sections=cart-icon-bubble")
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (sections) {
          if (!sections || !sections["cart-icon-bubble"]) return;
          var html = new DOMParser().parseFromString(sections["cart-icon-bubble"], "text/html");
          var fresh = html.querySelector(".shopify-section");
          if (fresh) bubble.innerHTML = fresh.innerHTML;
        })
        .catch(function () {});
    }
  };

  Feed.prototype.notify = function (message, withCartLink) {
    var toast = this.toast;
    toast.innerHTML = "";
    toast.appendChild(el("span", { text: message }));
    if (withCartLink) toast.appendChild(el("a", { href: this.cartUrl, text: this.t.viewCart }));
    toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(function () { toast.hidden = true; }, 3500);
  };

  Feed.prototype.trapFocus = function (e) {
    var nodes = Array.prototype.filter.call(
      this.modal.querySelectorAll("button:not([disabled]), a[href], select, [tabindex]:not([tabindex='-1'])"),
      function (n) { return n.offsetParent !== null; },
    );
    if (!nodes.length) return;
    var first = nodes[0];
    var last = nodes[nodes.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  Feed.prototype.destroy = function () {
    clearInterval(this.slideTimer);
    if (this.previewObserver) this.previewObserver.disconnect();
    if (this.slideObserver) this.slideObserver.disconnect();
    if (this.slides) this.slides.forEach(function (s) { if (s.hls) s.hls.destroy(); });
    if (this.modal) {
      if (this.isOpen) document.documentElement.style.overflow = this.prevOverflow || "";
      this.modal.remove();
    }
  };

  function init(scope) {
    (scope || document).querySelectorAll("[data-stagecart-feed]").forEach(function (root) {
      if (root.__stagecartFeed) return;
      root.__stagecartFeed = new Feed(root);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { init(); });
  } else {
    init();
  }

  document.addEventListener("shopify:section:load", function (e) { init(e.target); });
  document.addEventListener("shopify:section:unload", function (e) {
    e.target.querySelectorAll("[data-stagecart-feed]").forEach(function (root) {
      if (root.__stagecartFeed) root.__stagecartFeed.destroy();
    });
  });
})();
