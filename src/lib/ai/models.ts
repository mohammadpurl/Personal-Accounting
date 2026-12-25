export const DEFAULT_MODEL='gpt-5.4-mini';
export const modelName=/^(?![sS][kK]-)[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
export type BillingProfile={billing:'platform'}|{
  billing:'personal';owner:string;model:string;credential:string|null
};
