import { useState } from "react";
import PropTypes from "prop-types";
import { eventImageUrl } from "../Utilities/EventImages";
import styles from "../../css/ProductPicture.module.css";

export default function ProductPicture({ filename, name, className = "" }) {
  const [failed, setFailed] = useState(null);
  return <div className={`${styles.picture} ${className}`}>
    {filename && filename !== failed
      ? <img src={eventImageUrl(filename)} alt={name} loading="lazy" decoding="async" onError={() => setFailed(filename)} />
      : <span>{filename ? "Image unavailable" : "No image"}</span>}
  </div>;
}
ProductPicture.propTypes = { filename: PropTypes.string, name: PropTypes.string.isRequired, className: PropTypes.string };
