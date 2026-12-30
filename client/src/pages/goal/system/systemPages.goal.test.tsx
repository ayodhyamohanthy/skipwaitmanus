// @vitest-environment jsdom
import React from 'react';
import {cleanup,render,screen,fireEvent} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {assertGoalPage} from '@/test/goalPageContract';
import App,{GOAL_PAGE as appGoal} from './GoalAppStates';
import Offline,{GOAL_PAGE as offlineGoal} from './GoalOffline';
import Emails,{GOAL_PAGE as emailGoal} from './GoalEmails';
import NotFound,{GOAL_PAGE as notFoundGoal} from './GoalNotFound';
import PublicAppStates from '../../AppStates';
import PublicOffline from '../../Offline';
import PublicEmails from '../../Emails';
import PublicNotFound from '../../NotFound';
vi.mock('wouter',()=>({Link:({href,children,...props}:any)=><a href={href}{...props}>{children}</a>}));
vi.mock('@/components/AppShell',()=>({AppShell:({children}:{children:React.ReactNode})=><>{children}</>}));
afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals()});
it.each([[App,appGoal],[Offline,offlineGoal],[Emails,emailGoal],[NotFound,notFoundGoal]] as const)('renders a fetch-free goal contract', (Page,goal)=>{const fetch=vi.fn();vi.stubGlobal('fetch',fetch);const {container}=render(<Page/>);assertGoalPage(container,goal);expect(fetch).not.toHaveBeenCalled()});
it('shows only a valid local draft on Offline',()=>{const url='https://careers.synthetic.example/jobs/123';localStorage.setItem('skipwait-pwa-referral-draft',JSON.stringify({name:'Synthetic candidate',targetUrl:url,updatedAt:1793310000000}));render(<Offline/>);expect(screen.getByText(url)).toBeTruthy()});
it('ignores malformed local draft',()=>{localStorage.setItem('skipwait-pwa-referral-draft','not-json');render(<Offline/>);expect(screen.getAllByRole('status')).toHaveLength(1)});
it('offers only the local 404 return links',()=>{render(<NotFound/>);expect(screen.getByRole('link',{name:'Go home'}).getAttribute('href')).toBe('/');expect(screen.getByRole('link',{name:'Explore companies'}).getAttribute('href')).toBe('/explore')});
it('covers every email selector plus distinct body/code/push/fallback branches without sending',()=>{const fetch=vi.fn();vi.stubGlobal('fetch',fetch);render(<Emails/>);const names=['Work-email code','Password reset','Welcome','Request claimed','Referral accepted','Referral passed','New message','Waiting for coverage','Slot opened','Review ready','Re-verify reminder','Report outcome','Payment receipt / failed'];for(const name of names){fireEvent.click(screen.getByRole('button',{name}));expect(screen.getByRole('article',{name})).toBeTruthy()}fireEvent.click(screen.getByRole('button',{name:'Work-email code'}));expect(screen.getByRole('img',{name:'Six-digit code'})).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Report outcome'}));expect(screen.getByText('Update on your report')).toBeTruthy();expect(fetch).not.toHaveBeenCalled()});
it.each([['/requests?draft=1','assign'],['//outside.synthetic.example','reload'],['https://outside.synthetic.example','reload'],['','reload']])('Offline retry handles %s without an external destination',(from,method)=>{const location={search:'?from='+encodeURIComponent(from),assign:vi.fn(),reload:vi.fn()};const originalWindow=window;vi.stubGlobal('window',new Proxy(originalWindow,{get(target,key){return key==='location'?location:Reflect.get(target,key,target)}}));render(<Offline/>);fireEvent.click(screen.getByRole('button',{name:'Try again'}));if(method==='assign'){expect(location.assign).toHaveBeenCalledWith(from);expect(location.reload).not.toHaveBeenCalled()}else{expect(location.reload).toHaveBeenCalledTimes(1);expect(location.assign).not.toHaveBeenCalled()}});

it.each([
  ['not-found',PublicNotFound,notFoundGoal],
  ['offline',PublicOffline,offlineGoal],
  ['emails',PublicEmails,emailGoal],
  ['app-states',PublicAppStates,appGoal],
] as const)('renders the unforced %s goal entrypoint without reads',async(_id,Page,goal)=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  const {container}=render(<Page/>);
  await screen.findByRole('heading',{level:1,name:goal.goalLine});
  assertGoalPage(container,goal);
  expect(fetch).not.toHaveBeenCalled();
});

// COPY-ask-words-live-pages (D-180, D-5830): the app-states error state uses referral-request wording.
it('shows the app-states error state with referral-request wording', () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Something went wrong' }));
  expect(screen.getByText('Nothing you did. Your referral requests and messages are safe.')).toBeTruthy();
  expect(screen.queryByText(/asks and messages/)).toBeNull();
});
