import { useEffect, useRef, useState } from "react";
import Axios from "axios";
import PropTypes from "prop-types";
import { ServerLocation } from "../../Utilities/Locations";
import { usePopup } from "../../Utilities/usePopup";
import { MAIN_MENU_SAVED } from "../../Utilities/MainMenu";

const LABEL_LENGTH = 128;
const MAX_MENU_ENTRIES = 120;

function isPublished(page) {
  return page.published === true || page.published === 1;
}

function move(items, index, amount) {
  const target = index + amount;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function pageTarget({ pageId = null, unavailablePageTitle }) {
  return { pageId, ...(unavailablePageTitle ? { unavailablePageTitle } : {}) };
}

function PageLinkSelect({ entry, id, label, hideLabel = false, pages, disabled, onChange }) {
  const unavailable = entry.pageId == null ? entry.unavailablePageTitle
    : !pages.some((page) => page.id === entry.pageId);
  return (
    <>
      {!hideLabel && <label className="form-label" htmlFor={id}>{label}</label>}
      <select id={id} className="form-select"
        aria-label={hideLabel ? label : undefined}
        value={entry.pageId ?? (unavailable ? "unavailable" : "")}
        disabled={disabled}
        onChange={(event) => {
          const page = pages.find((candidate) => String(candidate.id) === event.target.value);
          onChange({ pageId: page?.id ?? null, pageTitle: page?.page_title ?? null, unavailablePageTitle: null });
        }}>
        <option value="">No page selected</option>
        {unavailable && <option value={entry.pageId ?? "unavailable"} disabled>
          {entry.pageTitle || "Previously selected page"} (unavailable)
        </option>}
        {pages.map((page) => <option key={page.id} value={page.id}>{page.page_title}</option>)}
      </select>
    </>
  );
}

PageLinkSelect.propTypes = {
  entry: PropTypes.shape({
    pageId: PropTypes.number,
    pageTitle: PropTypes.string,
    unavailablePageTitle: PropTypes.string,
  }).isRequired,
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  hideLabel: PropTypes.bool,
  pages: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.number.isRequired,
    page_title: PropTypes.string.isRequired,
  })).isRequired,
  disabled: PropTypes.bool.isRequired,
  onChange: PropTypes.func.isRequired,
};

export default function EditMainMenu() {
  const { showConfirm } = usePopup("Edit Main Menu");
  const [menu, setMenu] = useState(null);
  const [pages, setPages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const nextKey = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      Axios.get(ServerLocation("/auth/mainMenu"), { signal: controller.signal, withCredentials: true }),
      Axios.get(ServerLocation("/auth/pages"), { signal: controller.signal, withCredentials: true }),
    ]).then(([menuResponse, pageResponse]) => {
      if (!menuResponse.data?.Status || !menuResponse.data.Result ||
          !Number.isSafeInteger(menuResponse.data.Result.version) || menuResponse.data.Result.version < 1 ||
          !Array.isArray(menuResponse.data.Result.items)) {
        throw new Error(menuResponse.data?.Error || "Main menu data is unavailable.");
      }
      if (!pageResponse.data?.Status || !Array.isArray(pageResponse.data.Result)) {
        throw new Error(pageResponse.data?.Error || "CMS pages are unavailable.");
      }

      const items = menuResponse.data.Result.items.map((item) => ({
        ...item,
        unavailablePageTitle: item.pageId == null ? item.pageTitle : null,
        clientKey: `menu-${nextKey.current++}`,
        children: item.children.map((child) => ({
          ...child,
          unavailablePageTitle: child.pageId == null && child.pageTitle ? child.pageTitle : null,
          clientKey: `submenu-${nextKey.current++}`,
        })),
      }));
      setMenu({ version: menuResponse.data.Result.version, items });
      setPages(pageResponse.data.Result.filter(isPublished));
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setError(failure.response?.data?.Error || failure.message || "Main menu data is unavailable.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  const menuEntryCount = menu?.items.reduce((count, item) => count + 1 + item.children.length, 0) ?? 0;
  const atEntryLimit = menuEntryCount >= MAX_MENU_ENTRIES;

  const updateItems = (update) => {
    setMenu((current) => current && ({ ...current, items: update(current.items) }));
    setDirty(true);
    setError("");
    setStatus("");
  };

  const updateItem = (index, changes) => updateItems((items) =>
    items.map((item, itemIndex) => itemIndex === index ? { ...item, ...changes } : item));

  const updateChild = (itemIndex, childKey, changes) => updateItems((items) =>
    items.map((item, index) => index === itemIndex ? {
      ...item,
      children: item.children.map((child) => child.clientKey === childKey ? { ...child, ...changes } : child),
    } : item));

  const addItem = () => {
    if (atEntryLimit) return;
    updateItems((items) => [...items, {
      clientKey: `menu-${nextKey.current++}`,
      title: "",
      children: [],
    }]);
  };

  const addChild = (itemIndex) => {
    if (atEntryLimit) return;
    updateItems((items) => items.map((item, index) => index === itemIndex ? {
      ...item,
      children: [...item.children, {
        clientKey: `submenu-${nextKey.current++}`,
        label: "",
        pageId: null,
        pageTitle: null,
        pagePublished: null,
        unavailablePageTitle: null,
      }],
    } : item));
  };

  const moveChild = (itemIndex, childIndex, amount) => updateItems((items) =>
    items.map((item, index) => index === itemIndex
      ? { ...item, children: move(item.children, childIndex, amount) }
      : item));

  const removeItem = async (item) => {
    const title = item.title.trim() || "this menu item";
    if (!await showConfirm(`Delete ${title} and its submenu?`, {
      title: "Delete Menu Item", confirmLabel: "Delete", confirmAction: "delete",
    })) return;
    updateItems((items) => items.filter(({ clientKey }) => clientKey !== item.clientKey));
  };

  const save = async (event) => {
    event.preventDefault();
    if (!menu || !dirty || saving) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      const payload = {
        version: menu.version,
        items: menu.items.map((item) => ({
          title: item.title,
          ...pageTarget(item),
          children: item.children.map((child) => ({ label: child.label, ...pageTarget(child) })),
        })),
      };
      const { data } = await Axios.put(ServerLocation("/auth/mainMenu"), payload, { withCredentials: true });
      if (!data?.Status || !Number.isSafeInteger(data.Result?.version)) {
        throw new Error(data?.Error || "Saving the main menu failed.");
      }
      setMenu((current) => current && ({ ...current, version: data.Result.version }));
      setDirty(false);
      setStatus("Menu saved.");
      window.dispatchEvent(new Event(MAIN_MENU_SAVED));
    } catch (failure) {
      setError(failure.response?.data?.Error || failure.message || "Saving the main menu failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="container-fluid pt-4 pb-5 text-white">
      <h2 className="mb-3">Edit Main Menu</h2>
      {error && <p role="alert" className="text-warning">{error}</p>}
      {loading && <p role="status">Loading main menu...</p>}
      {!loading && menu && (
        <form onSubmit={save} aria-label="Main menu editor">
          <div className="row g-3" data-testid="main-menu-cards">
            {menu.items.map((item, itemIndex) => (
              <div className="col-12 col-xl-6" key={item.clientKey}>
                <section className="card h-100 bg-dark border-secondary text-white p-3" data-testid="main-menu-card">
                  <div className="px-2 border-start border-end border-dark" data-testid="menu-item-controls">
                    <div className="row g-2 align-items-end">
                      <div className="col">
                        <label className="form-label" htmlFor={`${item.clientKey}-title`}>Main menu</label>
                        <input
                          id={`${item.clientKey}-title`}
                          className="form-control"
                          value={item.title}
                          disabled={saving}
                          onChange={(event) => updateItem(itemIndex, { title: event.target.value })}
                          maxLength={LABEL_LENGTH}
                          required
                        />
                      </div>
                      <div className="col">
                        <PageLinkSelect entry={item} id={`${item.clientKey}-page`} label="Link"
                          pages={pages} disabled={saving} onChange={(changes) => updateItem(itemIndex, changes)} />
                      </div>
                      <div className="col-auto d-flex gap-1">
                        <button type="button" className="btn btn-sm btn-outline-light" aria-label="Move up"
                          disabled={itemIndex === 0 || saving}
                          onClick={() => updateItems((items) => move(items, itemIndex, -1))}>↑</button>
                        <button type="button" className="btn btn-sm btn-outline-light" aria-label="Move down"
                          disabled={itemIndex === menu.items.length - 1 || saving}
                          onClick={() => updateItems((items) => move(items, itemIndex, 1))}>↓</button>
                        <button type="button" className="btn btn-sm btn-outline-danger" aria-label="Delete menu item"
                          disabled={saving} onClick={() => removeItem(item)}>
                          <i className="bi bi-x-lg" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {item.children.length > 0 && (
                    <div className="d-flex flex-column gap-2 border border-secondary rounded p-2 mt-2" data-testid="submenu-box">
                      {item.children.map((child, childIndex) => (
                          <div className="row gx-2 align-items-end" data-testid="submenu-row" key={child.clientKey}>
                            <div className="col">
                              {childIndex === 0 &&
                                <label className="form-label" htmlFor={`${child.clientKey}-label`}>Submenu</label>}
                              <input
                                id={`${child.clientKey}-label`}
                                className="form-control"
                                aria-label={childIndex > 0 ? "Submenu" : undefined}
                                value={child.label}
                                disabled={saving}
                                onChange={(event) => updateChild(itemIndex, child.clientKey, { label: event.target.value })}
                                maxLength={LABEL_LENGTH}
                                required
                              />
                            </div>
                            <div className="col">
                              <PageLinkSelect entry={child} id={`${child.clientKey}-page`} label="Link"
                                hideLabel={childIndex > 0} pages={pages} disabled={saving}
                                onChange={(changes) => updateChild(itemIndex, child.clientKey, changes)} />
                            </div>
                            <div className="col-auto d-flex gap-1">
                              <button type="button" className="btn btn-sm btn-outline-light" aria-label="Move up"
                                disabled={childIndex === 0 || saving}
                                onClick={() => moveChild(itemIndex, childIndex, -1)}>↑</button>
                              <button type="button" className="btn btn-sm btn-outline-light" aria-label="Move down"
                                disabled={childIndex === item.children.length - 1 || saving}
                                onClick={() => moveChild(itemIndex, childIndex, 1)}>↓</button>
                              <button type="button" className="btn btn-sm btn-outline-danger" aria-label="Remove submenu item"
                                disabled={saving}
                                onClick={() => updateItem(itemIndex, {
                                  children: item.children.filter((entry) => entry.clientKey !== child.clientKey),
                                })}>
                                <i className="bi bi-x-lg" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                      ))}
                    </div>
                  )}
                  <button type="button" className="btn btn-outline-info align-self-start mt-3"
                    disabled={saving || atEntryLimit} onClick={() => addChild(itemIndex)}>Add Submenu</button>
                </section>
              </div>
            ))}
            <div className="col-12 col-xl-6">
              <button type="button" className="card h-100 w-100 bg-dark border-secondary text-white p-3"
                data-testid="add-menu-card" aria-label="Add main menu item" disabled={saving || atEntryLimit} onClick={addItem}>
                <span className="fs-1" aria-hidden="true">+</span>
              </button>
            </div>
          </div>
          <div className="d-flex align-items-center gap-3 mt-4">
            <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
              {saving ? "Saving..." : "Save menu"}
            </button>
            <span role="status">{status}</span>
          </div>
        </form>
      )}
    </main>
  );
}
