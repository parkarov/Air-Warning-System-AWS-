import { forecastLabel, type Forecast } from "../data/rankings";

// Same colours as the old arrow icons (and the Location Overview counts).
const colors: Record<Forecast, string> = {
  up: "text-[#009951]",
  steady: "text-[#BF6A02]",
  down: "text-[#C00F0C]",
};

type ComfortLabelProps = {
  forecast: Forecast;
  className?: string;
};

/** A zone's comfort rating as a coloured word: Good / Fair / Poor. */
export default function ComfortLabel({ forecast, className = "text-sm font-bold" }: ComfortLabelProps) {
  return <span className={`${colors[forecast]} ${className}`}>{forecastLabel[forecast]}</span>;
}
