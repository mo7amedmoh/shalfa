import { MapPin } from 'lucide-react';
import { googleMapsUrl } from '../../domain/schoolMap';
import type { SchoolRecord } from './schoolTypes';

export function SchoolLocationLink({ school }: {
  school: Pick<SchoolRecord, 'school_name' | 'latitude' | 'longitude'>;
}) {
  const url = googleMapsUrl(school.latitude, school.longitude);
  if (!url) return <span className="text-slate-400">غير متاح</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={`${school.latitude}, ${school.longitude}`}
      aria-label={`فتح موقع ${school.school_name} على Google Maps`}
      className="inline-flex items-center gap-1 font-semibold text-brand-800 underline"
    >
      <MapPin size={14} aria-hidden="true" />
      فتح الموقع
    </a>
  );
}
