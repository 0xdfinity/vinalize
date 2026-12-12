export type DataKind = "price" | "result";

export interface DataPoint {
  key: string;
  kind: DataKind;
  value: string;
  decimals?: number;
}

export interface SubmissionDecision {
  key: string;
  kind: DataKind;
  scaled: string;
  decimals: number;
}
