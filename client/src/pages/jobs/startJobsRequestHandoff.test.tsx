// @vitest-environment jsdom
// D-954: /request → /ask reads the current search at navigation time and forwards only the allowed
// hand-off fields; an earlier /jobs search query cannot ride into the ask composer.
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Route, Switch } from "wouter";
import { afterEach, describe, expect, it } from "vitest";
import { RequestRedirect } from "@/lib/requestRedirect";

function Routes() {
  return (
    <Switch>
      <Route path="/jobs"><p data-testid="jobs-route">Jobs</p></Route>
      <Route path="/request" component={RequestRedirect} />
      <Route path="/ask"><p data-testid="ask-route">Ask</p></Route>
    </Switch>
  );
}

afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

describe("/request redirect into the ask composer (D-954)", () => {
  it("keeps only the allowed fast-track and post hand-off fields", async () => {
    window.history.replaceState(null, "", "/request?fast=abc-123-xyz-456&referCompany=acme&referAlias=avery&post=9&q=engineer&location=India&job=7&workMode=remote&company=stripe");
    render(<Routes />);
    expect(await screen.findByTestId("ask-route")).toBeTruthy();
    expect(window.location.pathname).toBe("/ask");
    const params = new URLSearchParams(window.location.search);
    expect(params.getAll("fast")).toEqual(["abc-123-xyz-456"]);
    expect(params.getAll("referCompany")).toEqual(["acme"]);
    expect(params.getAll("referAlias")).toEqual(["avery"]);
    expect(params.getAll("post")).toEqual(["9"]);
    for (const key of ["q", "location", "job", "workMode", "company"]) expect(params.has(key)).toBe(false);
  });

  it("a /jobs?q=engineer render cannot leak q through /request", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer&location=India&job=7");
    render(<Routes />);
    expect(await screen.findByTestId("jobs-route")).toBeTruthy();
    act(() => { window.history.pushState(null, "", "/request"); });
    expect(await screen.findByTestId("ask-route")).toBeTruthy();
    expect(window.location.pathname).toBe("/ask");
    expect(window.location.search).toBe("");
  });

  it("a plain /start Continue's /request target reaches plain /ask", async () => {
    window.history.replaceState(null, "", "/request");
    render(<Routes />);
    expect(await screen.findByTestId("ask-route")).toBeTruthy();
    expect(window.location.pathname).toBe("/ask");
    expect(window.location.search).toBe("");
  });
});
