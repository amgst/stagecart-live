/* Stagecart shoppable video player: video, shoppable products, comments and analytics. */
(function () {
  "use strict";

  var SID_KEY = "stagecart_sid";
  var NAME_KEY = "stagecart_name";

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
    var currency = (window.Shopify && Shopify.currency && Shopify.currency.active) || "USD";
    try {
      return new Intl.NumberFormat(document.documentElement.lang || undefined, {
        style: "currency",
        currency: currency,
      }).format(cents / 100);
    } catch (e) {
      return (cents / 100).toFixed(2) + " " + currency;
    }
  }

  function sizedImage(url, width) {
    if (!url) return null;
    if (url.indexOf("//") === 0) url = "https:" + url;
    return url + (url.indexOf("?") > -1 ? "&" : "?") + "width=" + width;
  }

  /** Shows where shoppers can comment and the featured product appears. */
  function isOpen(status) {
    return status === "published" || status === "live";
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

  function Player(root) {
    this.root = root;
    this.mount = root.querySelector(".stagecart__mount");
    this.proxy = root.dataset.proxy;
    this.shopRoot = root.dataset.root || "/";
    this.cartUrl = root.dataset.cartUrl || "/cart";
    this.showId = root.dataset.showId || "";
    this.autoplay = root.dataset.autoplay === "true";
    this.chatEnabled = root.dataset.chat === "true";
    this.designMode = root.dataset.designMode === "true";
    this.sid = sessionId();
    this.products = {};
    this.viewTracked = false;
    this.lastMessageKey = "";
    try {
      this.t = JSON.parse(root.querySelector("[data-stagecart-i18n]").textContent);
    } catch (e) {
      this.t = {};
    }
    this.load();
  }

  Player.prototype.api = function (path, options) {
    return fetch(this.proxy + path, Object.assign({ credentials: "same-origin" }, options || {})).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw Object.assign(new Error(body.error || res.statusText), { status: res.status });
        return body;
      });
    });
  };

  Player.prototype.track = function (type, productId) {
    if (!this.show) return;
    var payload = JSON.stringify({ showId: this.show.id, sid: this.sid, type: type, productId: productId || null });
    fetch(this.proxy + "/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(function () {});
  };

  Player.prototype.load = function () {
    var self = this;
    var query = this.showId ? "?id=" + encodeURIComponent(this.showId) : "";
    this.api("/show" + query)
      .then(function (data) {
        if (!data.show) return self.renderEmpty();
        self.show = data.show;
        self.render(data.viewers || 0);
      })
      .catch(function (err) {
        console.warn("[Stagecart]", err);
        self.renderEmpty();
      });
  };

  Player.prototype.renderEmpty = function () {
    this.mount.innerHTML = "";
    if (this.designMode) {
      this.mount.appendChild(el("div", { class: "stagecart__empty", text: this.t.noShow }));
    } else {
      this.root.hidden = true;
    }
  };

  Player.prototype.render = function (viewers) {
    var t = this.t;
    var show = this.show;
    this.mount.innerHTML = "";

    // Player area
    this.video = el("video", {
      class: "stagecart__video",
      playsinline: true,
      "webkit-playsinline": true,
      controls: true,
      muted: this.autoplay,
      preload: "metadata",
    });
    this.video.muted = this.autoplay;
    if (show.posterUrl) this.video.poster = sizedImage(show.posterUrl, 1080);
    this.badge = el("span", { class: "stagecart__badge" });
    this.viewers = el("span", { class: "stagecart__viewers" });
    this.overlay = el("div", { class: "stagecart__overlay" });
    this.unmute = el("button", {
      type: "button",
      class: "stagecart__unmute",
      text: t.unmute,
      hidden: true,
      onclick: function () {
        this.video.muted = false;
        this.unmute.hidden = true;
      }.bind(this),
    });
    this.pinned = el("div", { class: "stagecart__pinned", hidden: true });

    var stage = el("div", { class: "stagecart__player" }, [
      this.video,
      el("div", { class: "stagecart__topbar" }, [this.badge, this.viewers]),
      this.overlay,
      this.unmute,
      this.pinned,
    ]);

    // Info
    var info = el("div", { class: "stagecart__info" }, [
      el("h3", { class: "stagecart__title", text: show.title }),
      show.description ? el("p", { class: "stagecart__desc", text: show.description }) : null,
    ]);

    // Chat
    this.chatList = this.chatEnabled ? el("ol", { class: "stagecart__messages" }) : null;
    this.chatForm = this.chatEnabled ? this.buildChatForm() : null;
    var chat = this.chatEnabled
      ? el("aside", { class: "stagecart__chat", "aria-label": t.chat }, [
          el("div", { class: "stagecart__chat-title", text: t.chat }),
          this.chatList,
          this.chatForm,
        ])
      : null;

    // Products
    this.productRow = el("div", { class: "stagecart__products", role: "list" });
    var shop = el("div", { class: "stagecart__shop" }, [
      el("div", { class: "stagecart__shop-title", text: t.shopTheShow }),
      this.productRow,
    ]);
    this.toast = el("div", { class: "stagecart__toast", role: "status", hidden: true });

    this.mount.appendChild(
      el("div", { class: "stagecart__layout" }, [
        el("div", { class: "stagecart__main" }, [stage, info]),
        chat,
      ]),
    );
    if (show.products.length) this.mount.appendChild(shop);
    this.mount.appendChild(this.toast);

    this.renderProducts();
    this.applyState({ status: show.status, playbackUrl: show.playbackUrl, pinnedProductId: show.pinnedProductId, viewers: viewers });
    this.sync();
    this.schedulePoll();

    var self = this;
    // Products with an "appears at" time become the featured card at that moment.
    this.timed = show.products
      .filter(function (p) { return p.showAt !== null && p.showAt !== undefined; })
      .sort(function (a, b) { return a.showAt - b.showAt; });
    if (this.timed.length) {
      this.video.addEventListener("timeupdate", function () {
        var now = self.video.currentTime || 0;
        var current = null;
        self.timed.forEach(function (p) { if (now >= p.showAt) current = p.id; });
        if (current !== self.timedId) {
          self.timedId = current;
          self.highlightPinned();
          self.renderPinned();
        }
      });
    }
    this.video.addEventListener("playing", function () {
      if (!self.viewTracked) {
        self.viewTracked = true;
        self.track("view");
      }
      if (self.video.muted) self.unmute.hidden = false;
    });
  };

  Player.prototype.buildChatForm = function () {
    var t = this.t;
    var self = this;
    var savedName = "";
    try { savedName = localStorage.getItem(NAME_KEY) || ""; } catch (e) {}
    var name = el("input", { type: "text", name: "name", maxlength: "30", placeholder: t.namePlaceholder, "aria-label": t.namePlaceholder, value: savedName });
    var body = el("input", { type: "text", name: "body", maxlength: "300", placeholder: t.messagePlaceholder, "aria-label": t.messagePlaceholder, required: true, autocomplete: "off" });
    var button = el("button", { type: "submit", text: t.send });
    var form = el("form", { class: "stagecart__chat-form" }, [name, body, button]);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var text = body.value.trim();
      if (!text) return;
      button.disabled = true;
      try { localStorage.setItem(NAME_KEY, name.value.trim()); } catch (err) {}
      self
        .api("/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ showId: self.show.id, sid: self.sid, name: name.value, body: text }),
        })
        .then(function () {
          body.value = "";
          self.sync();
        })
        .catch(function (err) {
          self.notify(err.message);
        })
        .finally(function () {
          button.disabled = false;
        });
    });
    return form;
  };

  Player.prototype.applyState = function (state) {
    var t = this.t;
    var prevStatus = this.show.status;
    var prevUrl = this.currentUrl;
    this.show.status = state.status;
    this.show.pinnedProductId = state.pinnedProductId;
    this.root.dataset.status = state.status;

    this.badge.textContent = state.status === "live" ? t.live : state.status === "ended" ? t.replay : t.upcoming;
    this.badge.className = "stagecart__badge stagecart__badge--" + state.status;
    // Published videos are on demand: no Live/Replay/Upcoming badge.
    this.badge.hidden = state.status === "published";
    this.viewers.textContent = state.status === "live" && state.viewers ? state.viewers + " " + t.watching : "";

    if (this.chatForm) {
      var open = isOpen(state.status);
      this.chatForm.hidden = !open;
      if (!open && !this.chatClosedNote && state.status === "ended") {
        this.chatClosedNote = el("p", { class: "stagecart__chat-closed", text: t.chatClosed });
        this.chatForm.parentNode.appendChild(this.chatClosedNote);
      }
    }

    if (state.status === "scheduled") {
      this.showCountdown();
    } else {
      this.overlay.hidden = true;
      clearInterval(this.countdownTimer);
    }

    if (state.playbackUrl && (state.playbackUrl !== prevUrl || prevStatus !== state.status)) {
      this.play(state.playbackUrl);
    }
    this.renderPinned();
    this.highlightPinned();
  };

  Player.prototype.showCountdown = function () {
    var t = this.t;
    var at = this.show.scheduledAt ? new Date(this.show.scheduledAt).getTime() : null;
    var overlay = this.overlay;
    overlay.hidden = false;
    var tick = function () {
      overlay.innerHTML = "";
      var diff = at ? at - Date.now() : 0;
      if (!at || diff <= 0) {
        overlay.appendChild(el("p", { text: t.startingSoon }));
        return;
      }
      var s = Math.floor(diff / 1000);
      var d = Math.floor(s / 86400);
      var h = Math.floor((s % 86400) / 3600);
      var m = Math.floor((s % 3600) / 60);
      var sec = s % 60;
      var parts = (d ? d + "d " : "") + (d || h ? h + "h " : "") + m + "m " + sec + "s";
      overlay.appendChild(el("p", { class: "stagecart__countdown-label", text: t.startsIn }));
      overlay.appendChild(el("p", { class: "stagecart__countdown", text: parts }));
      overlay.appendChild(
        el("p", {
          class: "stagecart__countdown-date",
          text: new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
        }),
      );
    };
    clearInterval(this.countdownTimer);
    tick();
    this.countdownTimer = setInterval(tick, 1000);
  };

  Player.prototype.play = function (mp4Url) {
    var self = this;
    var video = this.video;
    this.currentUrl = mp4Url;
    // Recorded videos stream adaptively when they can: fast start, then full
    // quality. The MP4 is the fallback.
    var streaming = this.show.hlsUrl && mp4Url === this.show.playbackUrl;
    var url = streaming ? this.show.hlsUrl : mp4Url;
    var fallBackToMp4 = function () {
      if (self.hls) {
        self.hls.destroy();
        self.hls = null;
      }
      video.src = mp4Url;
      start();
    };
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    var start = function () {
      if (self.autoplay) {
        var p = video.play();
        if (p && p.catch) p.catch(function () {});
      }
    };
    // MP4 and other plain video files play natively.
    if (!isHls(url) || video.canPlayType("application/vnd.apple.mpegurl")) {
      if (streaming) {
        video.addEventListener("error", function onError() {
          video.removeEventListener("error", onError);
          if (self.currentUrl === mp4Url && video.src.indexOf(".m3u8") > -1) fallBackToMp4();
        });
      }
      video.src = url;
      start();
      return;
    }
    loadHls(this.root.dataset.hlsSrc)
      .then(function (Hls) {
        if (!Hls || !Hls.isSupported()) {
          if (streaming) return fallBackToMp4();
          video.src = url;
          return start();
        }
        var hls = new Hls({
          lowLatencyMode: self.show.status === "live",
          capLevelToPlayerSize: true,
          abrEwmaDefaultEstimate: 2000000,
        });
        self.hls = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, start);
        hls.on(Hls.Events.ERROR, function (_e, data) {
          // A live stream 404s until the encoder connects; retry quietly.
          if (data.fatal && streaming) return fallBackToMp4();
          if (data.fatal) {
            hls.destroy();
            self.hls = null;
            setTimeout(function () {
              if (self.currentUrl === mp4Url) self.play(mp4Url);
            }, 5000);
          }
        });
        hls.loadSource(url);
        hls.attachMedia(video);
      })
      .catch(function (err) {
        console.warn("[Stagecart] Could not load the video library", err);
        if (streaming) fallBackToMp4();
      });
  };

  Player.prototype.sync = function () {
    var self = this;
    if (!this.show) return Promise.resolve();
    var q = "?showId=" + encodeURIComponent(this.show.id) + "&sid=" + encodeURIComponent(this.sid);
    return this.api("/sync" + q)
      .then(function (data) {
        var statusChanged = data.status !== self.show.status;
        self.applyState(data);
        self.renderMessages(data.messages || []);
        if (statusChanged) self.schedulePoll();
      })
      .catch(function (err) {
        console.warn("[Stagecart] sync failed", err);
      });
  };

  Player.prototype.schedulePoll = function () {
    var self = this;
    clearInterval(this.pollTimer);
    var status = this.show.status;
    if (status === "ended") return; // Replays don't change.
    var every = status === "live" ? 4000 : 15000;
    this.pollTimer = setInterval(function () {
      if (document.hidden) return;
      self.sync();
    }, every);
  };

  Player.prototype.renderMessages = function (messages) {
    if (!this.chatList) return;
    var key = messages.map(function (m) { return m.id; }).join(",");
    if (key === this.lastMessageKey) return;
    this.lastMessageKey = key;
    var t = this.t;
    var list = this.chatList;
    var atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.innerHTML = "";
    if (!messages.length) {
      list.appendChild(el("li", { class: "stagecart__message stagecart__message--empty", text: t.noChat }));
    }
    messages.forEach(function (m) {
      list.appendChild(
        el("li", { class: "stagecart__message" + (m.host ? " stagecart__message--host" : "") }, [
          el("strong", { text: m.host ? t.host : m.name }),
          " ",
          el("span", { text: m.body }),
        ]),
      );
    });
    if (atBottom || !this.chatScrolled) {
      list.scrollTop = list.scrollHeight;
      this.chatScrolled = true;
    }
  };

  Player.prototype.renderProducts = function () {
    var self = this;
    this.show.products.forEach(function (p) {
      var card = el("div", { class: "stagecart__card", role: "listitem", "data-product-id": p.id });
      self.productRow.appendChild(card);
      self.products[p.id] = { meta: p, card: card, data: null };
      self.renderCard(p.id);
      fetch(self.shopRoot + "products/" + encodeURIComponent(p.handle) + ".js")
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          self.products[p.id].data = data;
          self.renderCard(p.id);
          self.renderPinned();
        })
        .catch(function () {});
    });
  };

  Player.prototype.productUrl = function (meta) {
    return this.shopRoot + "products/" + meta.handle;
  };

  Player.prototype.buildBuyControls = function (productId, compact) {
    var self = this;
    var t = this.t;
    var entry = this.products[productId];
    var data = entry.data;
    var variants = data ? data.variants : [];
    var available = variants.filter(function (v) { return v.available; });
    var select = null;
    if (variants.length > 1) {
      select = el(
        "select",
        { class: "stagecart__variant", "aria-label": t.options },
        variants.map(function (v) {
          return el("option", { value: String(v.id), disabled: !v.available, text: v.title + (v.available ? "" : " — " + t.soldOut) });
        }),
      );
      if (available[0]) select.value = String(available[0].id);
    }
    var soldOut = data && available.length === 0;
    var button = el("button", {
      type: "button",
      class: "stagecart__add" + (compact ? " stagecart__add--compact" : ""),
      disabled: !data || soldOut,
      text: soldOut ? t.soldOut : this.show.buttonText || t.addToCart,
    });
    button.addEventListener("click", function () {
      var variantId = select ? select.value : available[0] && available[0].id;
      if (!variantId) return;
      self.addToCart(productId, variantId, button);
    });
    return el("div", { class: "stagecart__buy" }, [select, button]);
  };

  Player.prototype.renderCard = function (productId) {
    var self = this;
    var entry = this.products[productId];
    var meta = entry.meta;
    var data = entry.data;
    var image = sizedImage((data && data.featured_image) || meta.imageUrl, 360);
    var price = data ? money(data.price) : meta.price || "";
    var link = function (child) {
      return el("a", {
        href: self.productUrl(meta),
        class: "stagecart__card-link",
        onclick: function () { self.track("product_click", productId); },
      }, [child]);
    };
    entry.card.innerHTML = "";
    entry.card.appendChild(link(image ? el("img", { src: image, alt: meta.title, loading: "lazy", width: "180", height: "180" }) : el("div", { class: "stagecart__card-placeholder" })));
    entry.card.appendChild(link(el("span", { class: "stagecart__card-title", text: (data && data.title) || meta.title })));
    entry.card.appendChild(el("span", { class: "stagecart__card-price", text: price }));
    entry.card.appendChild(this.buildBuyControls(productId, false));
  };

  /** The product on top of the video: the timed one on screen now, else the featured one. */
  Player.prototype.pinnedId = function () {
    return this.timedId || this.show.pinnedProductId;
  };

  Player.prototype.highlightPinned = function () {
    var pinnedId = this.pinnedId();
    Object.keys(this.products).forEach(function (id) {
      this.products[id].card.classList.toggle("is-pinned", id === pinnedId);
    }, this);
  };

  Player.prototype.renderPinned = function () {
    var t = this.t;
    var id = this.pinnedId();
    var entry = id && this.products[id];
    if (!entry || !isOpen(this.show.status)) {
      this.pinned.hidden = true;
      this.pinnedFor = null;
      return;
    }
    var key = id + (entry.data ? ":loaded" : "");
    if (this.pinnedFor === key) return;
    this.pinnedFor = key;
    var self = this;
    var meta = entry.meta;
    var data = entry.data;
    var image = sizedImage((data && data.featured_image) || meta.imageUrl, 160);
    this.pinned.innerHTML = "";
    this.pinned.appendChild(image ? el("img", { src: image, alt: "", width: "56", height: "56" }) : null);
    this.pinned.appendChild(
      el("div", { class: "stagecart__pinned-body" }, [
        el("span", { class: "stagecart__pinned-label", text: t.featured }),
        el("a", {
          href: this.productUrl(meta),
          class: "stagecart__pinned-title",
          text: (data && data.title) || meta.title,
          onclick: function () { self.track("product_click", id); },
        }),
        el("span", { class: "stagecart__pinned-price", text: data ? money(data.price) : meta.price || "" }),
      ]),
    );
    this.pinned.appendChild(this.buildBuyControls(id, true));
    this.pinned.hidden = false;
  };

  Player.prototype.addToCart = function (productId, variantId, button) {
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
        self.track("add_to_cart", productId);
        self.notify(t.added, true);
        self.refreshCartUi();
      })
      .catch(function (err) {
        self.notify(err.message || t.addError);
      })
      .finally(function () {
        button.disabled = false;
        button.textContent = label;
      });
  };

  /** Best effort: update the theme's cart count without a page reload. */
  Player.prototype.refreshCartUi = function () {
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
    fetch(root + "cart.js")
      .then(function (res) { return res.json(); })
      .then(function (cart) {
        document.querySelectorAll("[data-cart-count], .cart-count-bubble span[aria-hidden]").forEach(function (node) {
          node.textContent = cart.item_count;
        });
      })
      .catch(function () {});
  };

  Player.prototype.notify = function (message, withCartLink) {
    var toast = this.toast;
    toast.innerHTML = "";
    toast.appendChild(el("span", { text: message }));
    if (withCartLink) toast.appendChild(el("a", { href: this.cartUrl, text: this.t.viewCart }));
    toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(function () { toast.hidden = true; }, 4000);
  };

  Player.prototype.destroy = function () {
    clearInterval(this.pollTimer);
    clearInterval(this.countdownTimer);
    if (this.hls) this.hls.destroy();
  };

  function init(scope) {
    (scope || document).querySelectorAll("[data-stagecart]").forEach(function (root) {
      if (root.__stagecart) return;
      root.__stagecart = new Player(root);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { init(); });
  } else {
    init();
  }

  // Theme editor: re-initialise when sections or blocks are re-rendered.
  document.addEventListener("shopify:section:load", function (e) { init(e.target); });
  document.addEventListener("shopify:section:unload", function (e) {
    e.target.querySelectorAll("[data-stagecart]").forEach(function (root) {
      if (root.__stagecart) root.__stagecart.destroy();
    });
  });
})();
