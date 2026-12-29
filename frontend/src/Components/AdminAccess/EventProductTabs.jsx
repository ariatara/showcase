import { useId, useRef, useState } from "react";
import PropTypes from "prop-types";
import styles from "../../../css/EventProductTabs.module.css";

export default function EventProductTabs({ children, nonMemberProducts, disabled = false, showMemberProducts = true }) {
  const id = useId();
  const [active, setActive] = useState("member");
  const tabRefs = useRef([]);
  const tabs = [
    ...(showMemberProducts ? [{ key: "member", label: "Member Products", content: children }] : []),
    { key: "non-member", label: "Non-Member Products", content: nonMemberProducts },
  ];
  const selected = tabs.some((tab) => tab.key === active) ? active : tabs[0].key;

  const handleKeyDown = (event, index) => {
    if (disabled) return;
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    setActive(tabs[next].key);
    tabRefs.current[next].focus();
  };

  return <div className={styles.card}>
    <div role="tablist" aria-label="Event product categories" className={styles.tabs}>
      {tabs.map(({ key, label }, index) => <button key={key} type="button" role="tab"
        ref={(element) => { tabRefs.current[index] = element; }}
        id={`${id}-tab-${key}`} aria-controls={`${id}-panel-${key}`}
        aria-selected={selected === key} tabIndex={selected === key ? 0 : -1}
        disabled={disabled} className={styles.tab}
        onClick={() => setActive(key)} onKeyDown={(event) => handleKeyDown(event, index)}>
        {label}
      </button>)}
    </div>
    {tabs.map(({ key, content }) => <div key={key} role="tabpanel" id={`${id}-panel-${key}`} aria-labelledby={`${id}-tab-${key}`}
      hidden={selected !== key} tabIndex={0} className={styles.panel}>
      {content}
    </div>)}
  </div>;
}

EventProductTabs.propTypes = { children: PropTypes.node.isRequired, nonMemberProducts: PropTypes.node.isRequired,
  disabled: PropTypes.bool, showMemberProducts: PropTypes.bool };
