window.__ModuleLoader__.load({
	id: "dsh-pending-red",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		// dsh-pending-red — browser half.
		//
		// A session row in the sidebar shows a status dot; while a session waits
		// for the user (approval / plan review / question) that dot is a "warning"
		// dot and the row carries node.pendingInteraction. The row itself has a
		// stable DOM anchor — data-row-key="session:<id>" — and its title span is
		// the only element whose class ends in "_title".
		//
		// The pending set is read from the same store the shipped sidebar reads:
		// ctx.get("uiSession").sessionStatus (Map<sessionId, {running,
		// pendingInteraction, completionUnread}>), with the legacy
		// pendingInteractions map as a fallback. Each read is guarded: some hosts
		// hand uiSession back through a scoped proxy that throws on nested reads.
		//
		// No services are injected: the store is reached through ctx.get(), which
		// is what keeps this plugin from breaking when a name is missing.

		var STYLE_ID = "dsh-pending-red-style";
		var ROW_PREFIX = "session:";
		var MARK = "data-dsh-pending";
		var CSS =
			"[" + MARK + '="1"] [class$="_title"]{color:#ff5f56 !important;}' +
			"[" + MARK + '="1"] [class$="_title"]:hover{color:#ff7b73 !important;}';

		/** Install the stylesheet once; several applies (HMR) share one <style>. */
		function ensureStyle() {
			if (document.getElementById(STYLE_ID)) return;
			var style = document.createElement("style");
			style.id = STYLE_ID;
			style.textContent = CSS;
			(document.head || document.documentElement).appendChild(style);
		}

		function removeStyle() {
			var style = document.getElementById(STYLE_ID);
			if (style) style.remove();
		}

		/** Resolve a service off the client root context, tolerating proxies. */
		function lookupService(ctx, name) {
			var svc = null;
			try {
				if (ctx && typeof ctx.get === "function") svc = ctx.get(name) || null;
			} catch (e) {
				svc = null;
			}
			if (svc) return svc;
			try {
				if (ctx && ctx.reflect && typeof ctx.reflect.get === "function") svc = ctx.reflect.get(name) || null;
			} catch (e) {
				svc = null;
			}
			if (svc) return svc;
			try {
				if (ctx && name in ctx) svc = ctx[name] || null;
			} catch (e) {
				svc = null;
			}
			return svc;
		}

		function isStore(value) {
			return !!value && typeof value.getSnapshot === "function" && typeof value.subscribe === "function";
		}

		/** The host's pending-interaction store, newest shape first. */
		function interactionStore(svc) {
			if (!svc) return null;
			var status = null;
			try {
				status = svc.sessionStatus;
			} catch (e) {
				status = null;
			}
			if (isStore(status)) return { store: status, source: "sessionStatus" };
			var pending = null;
			try {
				pending = svc.pendingInteractions;
			} catch (e) {
				pending = null;
			}
			if (isStore(pending)) return { store: pending, source: "pendingInteractions" };
			return null;
		}

		function pendingOf(value, source) {
			if (!value) return null;
			if (source === "sessionStatus") return value.pendingInteraction || null;
			return value;
		}

		function apply(ctx) {
			ensureStyle();

			var store = null;
			var source = null;
			var unsubscribe = null;
			var timer = null;
			var observer = null;
			var queued = false;

			function pendingIds() {
				var ids = new Set();
				if (!store) return ids;
				var snapshot = null;
				try {
					snapshot = store.getSnapshot();
				} catch (e) {
					return ids;
				}
				if (!snapshot || typeof snapshot.forEach !== "function") return ids;
				try {
					snapshot.forEach(function (value, sessionId) {
						if (pendingOf(value, source)) ids.add(sessionId);
					});
				} catch (e) {
					/* a snapshot that cannot be walked is simply no pending rows */
				}
				return ids;
			}

			/** Re-mark every rendered session row; cheap: a handful of rows. */
			function paint() {
				var ids = pendingIds();
				var rows = document.querySelectorAll('[data-row-key^="' + ROW_PREFIX + '"]');
				for (var i = 0; i < rows.length; i++) {
					var row = rows[i];
					var key = row.getAttribute("data-row-key") || "";
					var sessionId = key.slice(ROW_PREFIX.length);
					if (ids.has(sessionId)) row.setAttribute(MARK, "1");
					else row.removeAttribute(MARK);
				}
			}

			function schedulePaint() {
				if (queued) return;
				queued = true;
				var run = function () {
					queued = false;
					try {
						paint();
					} catch (e) {}
				};
				if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
				else setTimeout(run, 16);
			}

			/** Bind the status store; false while it is not resolvable yet. */
			function bind() {
				var svc = lookupService(ctx, "uiSession");
				var found = interactionStore(svc);
				if (!found) return false;
				if (found.store === store) return true;
				if (unsubscribe) {
					try {
						unsubscribe();
					} catch (e) {}
					unsubscribe = null;
				}
				store = found.store;
				source = found.source;
				try {
					unsubscribe = store.subscribe(function () {
						schedulePaint();
					});
				} catch (e) {
					unsubscribe = null;
				}
				return true;
			}

			ctx.effect(function () {
				// The uiSession entry may still be activating when this one applies,
				// so keep retrying until the store resolves.
				timer = setInterval(function () {
					try {
						if (bind()) paint();
					} catch (e) {}
				}, 700);
				try {
					bind();
				} catch (e) {}
				try {
					paint();
				} catch (e) {}

				if (typeof MutationObserver === "function") {
					observer = new MutationObserver(function () {
						schedulePaint();
					});
					observer.observe(document.body, {
						childList: true,
						subtree: true,
						attributes: true,
						attributeFilter: ["data-row-key"],
					});
				}

				return function () {
					if (timer) clearInterval(timer);
					timer = null;
					if (observer) {
						try {
							observer.disconnect();
						} catch (e) {}
						observer = null;
					}
					if (unsubscribe) {
						try {
							unsubscribe();
						} catch (e) {}
						unsubscribe = null;
					}
					store = null;
					source = null;
					removeStyle();
					var rows = document.querySelectorAll("[" + MARK + "]");
					for (var i = 0; i < rows.length; i++) rows[i].removeAttribute(MARK);
				};
			}, "dsh-pending-red: pending title colour");
		}

		exports.apply = apply;
		exports.inject = [];
		return module.exports;
	}
});
