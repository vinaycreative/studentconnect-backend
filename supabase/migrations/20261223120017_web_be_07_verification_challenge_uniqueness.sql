create unique index if not exists website_domains_verification_token_uq
  on public.website_domains(verification_token)
  where verification_token is not null;
