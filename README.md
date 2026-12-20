This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Optional server assets

Production uses the sensitive `FACESCAN_HYBRID_KEY` variable at build time and
runtime. Keep it out of public variables and source control. Local development
without the key uses the standard review. With the key configured in
`.env.local`, run `node scripts/prepare-encoder.mjs` before `npm run dev`.
Use Node 24 or newer for builds with the hybrid enabled. The build verifies
the [pinned FaRL checkpoint](https://huggingface.co/Green-Sky/FaRL-Base-Patch16-LAIONFace20M-ep64/tree/660bf20b4a48a1055aec17c9e07dbd26f5cc039f)
and converts only its vision tower to ONNX. It checks the resulting digest
and runs a local inference check before packaging. No scans contact the model host.
The [FaRL encoder](https://github.com/FacePerceiver/FaRL) is frozen. Hybrid v3
uses the two regression ensembles and their matching routing parameters.
On a refit, validate and refresh the reference output in scripts/verify-hybrid.ts.
Keep the sealed parameters in `models/`, outside `public/`. Repack a private
fit with `python scripts/pack-hybrid.py <fit-directory>` using NumPy,
cryptography and the matching key in the shell environment.

### Data credits

The fitted parameters use [SCUT-FBP5500](https://github.com/HCIILAB/SCUT-FBP5500-Database-Release),
[MEBeauty](https://github.com/fbplab/MEBeauty-database), and the
[Face Research Lab London Set](https://figshare.com/articles/dataset/Face_Research_Lab_London_Set/5047666/5)
by Lisa DeBruine and Benedict Jones ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
London photos were aligned and the ratings rescaled. The research datasets
have separate terms. Check your own permissions before reuse.
