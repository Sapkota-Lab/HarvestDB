export default function LabBrand({ className = "" }) {
  return (
    <div className={`lab-brand ${className}`}>
      <img src={`${import.meta.env.BASE_URL}uk-logo.png`} alt="" />
      <div className="lab-brand-text">
        <span>University of Kentucky</span>
        <strong>Sapkota Horticultural<br />Breeding and Genetics Lab</strong>
      </div>
    </div>
  );
}
