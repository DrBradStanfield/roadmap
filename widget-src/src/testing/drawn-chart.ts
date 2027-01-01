import type { ChartDataset } from 'chart.js';
import type { ChartPoint } from '../components/HistoryPanel';

type Line<Point extends ChartPoint = ChartPoint> = ChartDataset<'line', Point[]>;

/** The parts of the config `TimeSeriesChart` gives Chart.js that the chart tests read. */
export interface DrawnChart {
  /** The values, then any limits as hollow dots. */
  data: { datasets: [values: Line, limits: Line<ChartPoint & { limit: string }>] };
  options: {
    animation?: false;
    plugins: {
      tooltip: { callbacks: { label(item: { raw: ChartPoint; parsed?: { y: number } }): string } };
      annotation?: { annotations: Record<string, { xMin: number; xMax: number; label: { display: boolean; content: string; z: number } }> };
    };
    scales: { y: { min: number; max: number; title: { text: string }; ticks: { autoSkip: boolean; count: number; callback(value: number): string } } };
  };
}
