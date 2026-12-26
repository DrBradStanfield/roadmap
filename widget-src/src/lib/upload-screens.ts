// Use the loaded upload bundle's uploadReview so the page and Save use the same code.
// `cloud` means the record lives in the person's cloud.
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import type { MetricType } from '@roadmap/health-core/units';
import type { UploadState } from '@roadmap/health-core/upload-flow';
import { uploadList } from '@roadmap/health-core/upload-list';
import { uploadListPage } from '@roadmap/health-core/upload-list-page';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
import { uploadView } from '@roadmap/health-core/upload-view';
import type { UploadEngine } from '../storage/upload-save-store';

// Use the plan basis age and sex for a letter's screening box. Pass the same person to saveUpload.
export function uploadScreens(engine: Pick<UploadEngine, 'uploadReview'>, s: UploadState, record: RoadmapFile, now: string, cloud: boolean, unitOf: (m: MetricType) => CellUnit, person?: ScreeningPerson) {
  const review = engine.uploadReview(s, record, now);
  return {
    review, list: uploadList(s, record, now, review, unitOf), view: uploadView(s, record, now, review, cloud, unitOf, person),
    page: uploadListPage(s, record, now, review, cloud, person),
  };
}
