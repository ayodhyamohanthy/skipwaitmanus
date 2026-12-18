// @vitest-environment jsdom
// Goal-on parity regressions for registered D-048-system-repair.
import React from 'react';
import {cleanup,render,screen,fireEvent,act}from'@testing-library/react';
import{afterEach,it,expect,vi}from'vitest';
import GoalAppStates from './GoalAppStates';
vi.mock('wouter',()=>({Link:({href,children,...rest}:any)=><a href={href}{...rest}>{children}</a>}));
afterEach(()=>{cleanup();vi.unstubAllGlobals()});
const chip=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
it('preserves Android Not now dismissal',()=>{render(<GoalAppStates/>);chip('Not now');expect(screen.queryByRole('button',{name:'Install app'})).toBeNull()});
it('preserves iPhone Got it dismissal',()=>{render(<GoalAppStates/>);chip('Install (iPhone)');chip('Got it');expect(screen.queryByText('Add skipwait.me to your Home Screen')).toBeNull()});
it('preserves offered beforeinstallprompt action',async()=>{render(<GoalAppStates/>);const prompt=vi.fn().mockResolvedValue(undefined);const offered=Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt,userChoice:Promise.resolve({outcome:'accepted'})});act(()=>{window.dispatchEvent(offered)});chip('Install app');await Promise.resolve();expect(prompt).toHaveBeenCalledTimes(1)});

it('shows an honest visible Loading message and retry reaches it',()=>{render(<GoalAppStates/>);chip('Offline');chip('Try again');expect(screen.getByRole('status',{name:'Loading'}).textContent).toContain('Loading');});
it('reports install dismissed and consumes the offered prompt',async()=>{render(<GoalAppStates/>);const prompt=vi.fn().mockResolvedValue(undefined);act(()=>window.dispatchEvent(Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt,userChoice:Promise.resolve({outcome:'dismissed'})})));chip('Install app');expect((await screen.findByRole('status')).textContent).toMatch(/Install dismissed/);chip('Install app');expect((await screen.findByRole('status')).textContent).toMatch(/hasn't offered/);expect(prompt).toHaveBeenCalledTimes(1)});
it('reports install errors and unavailable API honestly',async()=>{render(<GoalAppStates/>);const prompt=vi.fn().mockRejectedValue(new Error('synthetic'));act(()=>window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'),{prompt,userChoice:Promise.resolve({outcome:'accepted'})})));chip('Install app');expect((await screen.findByRole('status')).textContent).toMatch(/didn't open/);chip('Install app');expect((await screen.findByRole('status')).textContent).toMatch(/hasn't offered/)});
it('reopens both dismissed install sheets from the chips',()=>{render(<GoalAppStates/>);chip('Not now');chip('Install (Android)');expect(screen.getByRole('button',{name:'Install app'})).toBeTruthy();chip('Install (iPhone)');chip('Got it');chip('Install (iPhone)');expect(screen.getByRole('button',{name:'Got it'})).toBeTruthy()});
it('keeps Push permission non-enrolling with a Settings link and no browser prompt',async()=>{const requestPermission=vi.fn();vi.stubGlobal('Notification',{requestPermission});render(<GoalAppStates/>);chip('Push permission');expect(screen.getByRole('link',{name:'Open notification settings'}).getAttribute('href')).toBe('/settings?section=notifications');expect(screen.queryByRole('button',{name:'Allow'})).toBeNull();chip('Not now');expect((await screen.findByRole('status')).textContent).toBe('Notifications stay off until you turn them on in Settings.');expect(requestPermission).not.toHaveBeenCalled()});
it('reopens the push state demo from its chip',()=>{render(<GoalAppStates/>);chip('Push permission');chip('Not now');chip('Push permission');expect(screen.getByRole('link',{name:'Open notification settings'})).toBeTruthy()});
