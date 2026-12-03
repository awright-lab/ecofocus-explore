// Synthetic public test inputs; no account IDs or credentials.
export const freshStudyFixtures = [
  {
    id: "9363b612-4db7-42b7-90d0-a92e3a65c8c1",
    fileName: "alpha-fresh-frequency-a.csv",
    csv: 'brand,note\nAlpha,first\nAlpha,second\n"Café, Inc",third\n,blank answer\n',
  },
  {
    id: "846e3eba-c1a8-4564-9d26-255cecce2571",
    fileName: "alpha-fresh-frequency-b.csv",
    csv: "brand,note\nOnly B,independent fixture\n",
  },
] as const;
