import { forecastLabel, type LocationRanking, type RankedZone, type Sensor } from "../data/rankings";
import ForecastIcon from "./ForecastIcon";
import SensorChart from "./SensorChart";

// Fixed locale + time zone so the server and browser render the same text.
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

type ZoneDetailsProps = {
  location: LocationRanking;
  zone: RankedZone;
};

export default function ZoneDetails({ location, zone }: ZoneDetailsProps) {
  // One chart per field: the comfort score, then every location and zone sensor.
  // Names must match the keys in the zone's history (see toHistory in ../data/sensors).
  const comfort: Sensor = { name: "Comfort", value: zone.score, forecast: zone.forecast };
  const charted: Sensor[] = [...location.sensors, ...zone.sensors];

  return (
    <div className="flex flex-col gap-4 rounded-sm border border-white/60 bg-[#F1F8FC]/50 p-4 shadow-[0_2px_6px_rgba(0,0,0,0.2)]">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm">{location.name}</p>
          <h2 className="text-xl font-bold text-[#2B2B2B]">{zone.zone}</h2>
          <p className="text-xs text-[#6B6B6B]">
            {zone.updatedAt ? `Live · updated ${timeFormat.format(zone.updatedAt)}` : "Sample data"}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm">Score</p>
          <p className="flex items-center justify-end gap-1.5 text-xl font-bold tabular-nums">
            <ForecastIcon forecast={zone.forecast} className="h-4 w-6" />
            {zone.score}
          </p>
          <p className="text-xs font-bold">{forecastLabel[zone.forecast]}</p>
        </div>
      </div>

      {zone.history?.length ? (
        // Comfort spans the full row; the other sensors sit two per row.
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          <div className="lg:col-span-2">
            <SensorChart sensor={comfort} history={zone.history} />
          </div>
          {charted.map((s) => (
            <SensorChart key={s.name} sensor={s} history={zone.history} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-[#6B6B6B]">No live readings for this zone.</p>
      )}
    </div>
  );
}
