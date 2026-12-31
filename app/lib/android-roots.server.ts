// SHA-256 of each public key (DER SubjectPublicKeyInfo) at https://android.googleapis.com/attestation/root, read 2027-01-01.
// Google renews a root's certificate on the same key, and older phones send the earlier one. So pin the key.
export const androidRoots: readonly string[] = [
  'feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae',
  '3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec',
  '448683040b314116a2de8d318812da1d14ee2102a661859d8a8750ab1e4234c1',
];
