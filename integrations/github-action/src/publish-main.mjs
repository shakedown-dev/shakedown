import { GitHubError } from './github.mjs';
import { publish } from './publish.mjs';

try {
  await publish();
} catch (e) {
  // A fork PR's pull_request token can't comment: say what to add instead of failing the PR.
  if (e instanceof GitHubError && (e.status === 403 || e.status === 404)) {
    console.log(
      `Could not post the comment (${e.status}): this token can't write to the pull request, as on a fork PR. Add the workflow_run companion (workflows/pr-comment.yml) to post comments for forks.`,
    );
  } else {
    console.error(e.message);
    process.exit(1);
  }
}
