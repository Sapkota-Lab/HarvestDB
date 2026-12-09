import { useEffect, useState } from "react";
import { fetchRecordImageContent } from "../services/api";

export default function AuthenticatedImage({ image }) {
  const [src, setSrc] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = null;

    setSrc(null);
    setError(null);

    async function loadImage() {
      try {
        const blob = await fetchRecordImageContent(
          image.id,
          controller.signal
        );

        if (controller.signal.aborted) return;

        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
        }
      }
    }

    loadImage();

    return () => {
      controller.abort();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [image.id]);

  if (error) {
    return <p className="form-error">{error}</p>;
  }

  if (!src) {
    return <p>Loading image...</p>;
  }

  return (
    <a href={src} target="_blank" rel="noopener noreferrer">
      <img src={src} alt={image.caption || image.category} />
    </a>
  );
}