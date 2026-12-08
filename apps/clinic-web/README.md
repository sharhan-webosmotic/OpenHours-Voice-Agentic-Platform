React dashboard for clinic staff. Scaffolded in a later prompt.

The Mobile App page's download is served by the API, not configured here. The APK lives in the
private bucket with the recordings, and the API signs a five-minute link to it when the button is
pressed. To publish a release, upload the signed APK to the bucket root as `ClinicAI.apk`,
replacing the previous one. The name is fixed in `apps/api/src/modules/devices/devices.service.ts`
(`ANDROID_APK_OBJECT_KEY`), so a different file name needs a code change and a redeploy. Upload it
with the `application/vnd.android.package-archive` media type so phones treat it as an app.
