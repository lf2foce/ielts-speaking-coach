import { clerkMiddleware } from "@clerk/nextjs/server";

// Next.js 16 renamed "middleware" to "proxy": this file is `proxy.ts` and exports
// a function named `proxy` (not `middleware.ts` / a default). clerkMiddleware()
// attaches Clerk's auth to every matched request but does NOT protect anything by
// default — so guests pass straight through and auth is opt-in per action, which
// is exactly the guest-or-login model here.
export const proxy = clerkMiddleware();

export const config = {
  matcher: [
    // Everything except Next internals and static files (skipping these keeps CSS,
    // JS and images from being run through auth logic).
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run on API routes.
    "/(api|trpc)(.*)",
  ],
};
