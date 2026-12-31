# Evidence capture and sanitization

The ?244,125 fictional fixture runs through the quotation service in an intentionally rolled-back database transaction. The create JSON is the actual object passed to `service.create`, with its fictional customer name and phone replaced by clearly labeled placeholders and the private note replaced by `[REDACTED PRIVATE NOTE]`. Other values remain the executed fixture values.

The update JSON is the actual object passed to `service.update`, plus `expectedUpdatedAt` derived from the actual timestamp passed as the service method?s separate concurrency argument. This addition represents the API contract; the test did not capture an HTTP request. Reload and duplication files are restricted projections of actual service results, not complete HTTP responses or unrestricted database records. IDs and timestamps belong to the fictional, rolled-back fixture.

The leakage file records assertion results without including the private note or its marker. Aggregate fixture evidence is written only after the intentional rollback completes. The independent concurrency fixture is deleted in its cleanup; baseline fingerprints were checked afterward.
