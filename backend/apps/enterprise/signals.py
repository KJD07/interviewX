"""Stored files go with their rows, including rows removed by a cascade
(account deletion). Deleted after commit, so a rolled-back delete never
loses a file."""

from django.db import transaction
from django.db.models.signals import post_delete
from django.dispatch import receiver

from apps.careers.models import CandidateProfile


def _delete_files_on_commit(*files):
    names = [(f.storage, f.name) for f in files if f and f.name]
    if names:
        transaction.on_commit(lambda: [storage.delete(name) for storage, name in names])


@receiver(post_delete, sender=CandidateProfile)
def delete_profile_resume(sender, instance, **kwargs):
    # Account deletion used to leave the profile resume behind.
    _delete_files_on_commit(instance.resume_file)
