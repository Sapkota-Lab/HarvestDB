export default function Wordmark({ as: Tag = "strong", className = "" }) {
  return <Tag className={`product-wordmark ${className}`}>Harvest<span>DB</span></Tag>;
}
