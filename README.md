# never give up

A small wall of internet finds. Open `index.html` to browse. Click an image to enlarge it and see its source. Choose **next random** or press **→** to shuffle through the visible images. Press Escape to get back to the wall.

The wall has no image limit. The count shows how many images are on the wall.

## Deploy

- **GitHub Pages** — In the repository’s [Pages settings](https://github.com/MadBonzz/never-give-up/settings/pages), select **Deploy from a branch**, choose **main** and **/ (root)**, then save.
- **Vercel** — Import this repository, choose the **Other** framework preset, leave the build command empty, and deploy from the repository root.

## Add a find

Open [the submission page](https://never-give-up-red.vercel.app/submit/), paste a public X or Twitter post link, and choose **add to the wall**. A post link imports all available photos. A link ending in `/photo/20` selects that attachment. Uncheck **Only add photo 20** to import the whole post. The result lists each selected photo and its status. If a download fails, submit the post again to retry. Successfully added photos will be skipped.

The importer checks the post ID and attachment number, then compares a small perceptual fingerprint against both the wall and the current batch. This catches resized, stretched, recompressed and some center-cropped reposts. Substantial edits can evade detection, and very similar images may be grouped together.

On your first new submission, open **Publishing access** and follow the link to create a fine-grained GitHub token. Choose **Only select repositories → MadBonzz/never-give-up** and **Contents → Read and write**. Paste the token into the form. **Remember on this device** is optional. The browser sends the token directly to GitHub. The extractor only handles public post IDs and photo filenames. The images and gallery update are published together in a single commit to `main`.

Vercel runs the public X photo extractor in `api/x-post.mjs` without any API keys. The GitHub Pages submission form uses that same Vercel endpoint.

## Delete a find

On the hosted wall, open an image and choose **delete…**. Use the same GitHub publishing access as the submission page and confirm **delete image**. The browser commits the removal of the entry and its unshared file together on `main`. Opening `index.html` directly from disk supports browsing only.

## Maintain the gallery

To add a find by hand, save the image in `images/` and copy an existing link inside `.wall` in `index.html`. Update its source URL, `data-credit`, image path, dimensions and alt text. Replace `data-hash` with the new image's fingerprint. With the site served locally over HTTP, run the following in the browser console using the new filename and paste the resulting string into `data-hash`.

```js
const { fingerprint } = await import('./submit/fingerprint.js');
const img = new Image();
img.src = './images/example.webp';
await img.decode();
fingerprint(img);
```

Run `node --test` with Node.js 22.12 or newer to check gallery coverage, duplicate detection, extraction, publishing and deletion. The tests simulate upstream services and GitHub writes.

Images link back to the posts or collections where they were found. The layout was inspired by [Jack Friks’ keep going](https://www.jackfriks.com/keep-going).
