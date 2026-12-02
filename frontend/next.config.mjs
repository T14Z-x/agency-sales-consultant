const defaultDistDir =
  process.env.NODE_ENV === 'development' ? '.next-dev' : '.next';
const distDir = process.env.NEXT_DIST_DIR?.trim() || defaultDistDir;

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir,
  reactStrictMode: true,
};

export default nextConfig;
